import { useCallback, useEffect, useRef, useState } from 'react'
import type { AccountInfo, FaucetConfig, Network, Transaction } from '@/config/public'
import type { Messages } from './messages'

export function useCurrentNetwork({ networks, site, mock }: FaucetConfig) {
  const [current, set] = useState(networks[0])
  const remember = site.features.rememberNetwork
  const key = 'faucet:network:' + (mock ? 'mock' : 'live')
  useEffect(() => {
    if (!remember) return
    try {
      const prior = localStorage.getItem(key)
      set(networks.find((network) => network.id === prior) ?? networks[0])
    } catch {
      /* Browser storage may be disabled. */
    }
  }, [networks, key, remember])
  return [
    current,
    (id: string) => {
      const next = networks.find((network) => network.id === id)
      if (!next || next === current) return
      set(next)
      if (remember) {
        try {
          localStorage.setItem(key, id)
        } catch {
          /* Memory only */
        }
      }
    }
  ] as const
}

// Mounted once per selected network. Discard late responses on switches and refreshes.
export function useAccount(chain: string, seconds: number) {
  const [account, set] = useState<AccountInfo | null>()
  const [loading, setLoading] = useState(false)
  const pending = useRef<AbortController | null>(null)
  const refresh = useCallback(async () => {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    setLoading(true)
    try {
      const response = await fetch('/api/network?chain=' + encodeURIComponent(chain), {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)])
      })
      if (!response.ok) throw Error()
      const data: AccountInfo = await response.json()
      if (!controller.signal.aborted) set({ ...data, updatedAt: data.updatedAt ?? Date.now() })
    } catch {
      if (!controller.signal.aborted) set(null)
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null
        setLoading(false)
      }
    }
  }, [chain])
  useEffect(() => {
    void refresh()
    const visible = () => {
      if (!document.hidden && !pending.current) void refresh()
    }
    const timer = window.setInterval(visible, seconds * 1000)
    window.addEventListener('focus', visible)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', visible)
      pending.current?.abort()
    }
  }, [refresh, seconds])
  return { account, refresh, loading }
}

// Keep only correctly shaped public recipients in storage. The server still checks the checksum.
export function recipientShape(value: string, network: Network) {
  if (/^0x[0-9a-f]{40}$/i.test(value)) return network.hint.includes('0x')
  const bech32 = value.toLowerCase().match(/^([a-z][a-z0-9]{0,31})1[ac-hj-np-z02-9]{38}$/)
  return !!bech32 && network.hint.split(' or ').includes(bech32[1] + '1…')
}

type RequestInfo = { id: string; address: string; amount: string; sentAt: number; hash?: string }
type Issue = { text: string; retryAt?: number }
type Lookup = 'checking' | 'missing' | 'offline' | 'found'
const retryWindow = 24 * 60 * 60 * 1000

function receipt(data: Transaction) {
  return (
    data &&
    ['confirmed', 'failed', 'pending', 'processing'].includes(data.status) &&
    typeof data.hash === 'string'
  )
}

async function lookup(id: string, signal?: AbortSignal): Promise<Transaction | undefined> {
  const response = await fetch('/api/claim?id=' + encodeURIComponent(id), {
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000)
  })
  if (response.status === 404) return
  if (!response.ok) throw Error()
  const data = await response.json()
  if (!receipt(data)) throw Error()
  return data
}

// This map also supports a round trip to another network if sessionStorage is blocked.
const memory = new Map<string, RequestInfo>()
function remember(key: string, entry: RequestInfo | null) {
  if (entry) memory.set(key, entry)
  else memory.delete(key)
  try {
    if (entry) sessionStorage.setItem(key, JSON.stringify(entry))
    else sessionStorage.removeItem(key)
  } catch {
    /* Memory only */
  }
}

function restore(key: string, network: Network): RequestInfo | null {
  try {
    const saved = memory.get(key) ?? JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (
      saved &&
      /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(saved.id) &&
      typeof saved.address === 'string' &&
      recipientShape(saved.address, network) &&
      typeof saved.amount === 'string' &&
      saved.amount.length <= 100 &&
      Number.isFinite(saved.sentAt) &&
      (!saved.hash || /^(?:0x)?[\da-f]{64}$/i.test(saved.hash))
    )
      return saved
  } catch {
    /* Unavailable or invalid storage. */
  }
  return null
}

export function useClaim(network: Network, mock: boolean, t: Messages, refresh: () => void) {
  const key = 'faucet:claim:' + (mock ? 'mock:' : 'live:') + network.id
  const [entry, setEntry] = useState<RequestInfo | null>(null)
  const [result, setResult] = useState<Transaction | null>(null)
  const [state, setState] = useState<Lookup>('checking')
  const [error, warn] = useState<Issue | null>(null)
  const [busy, setBusy] = useState(false)
  const [token, setToken] = useState('')
  const [reset, resetWidget] = useState(0)
  const lock = useRef(false)
  useEffect(() => {
    setEntry(restore(key, network))
  }, [key, network])

  const track = useCallback(
    (request: RequestInfo | null) => {
      remember(key, request)
      setEntry(request)
    },
    [key]
  )
  const accept = useCallback(
    (request: RequestInfo, tx: Transaction) => {
      setResult(tx)
      setState('found')
      warn(null)
      if (tx.hash && tx.hash !== request.hash) track({ ...request, hash: tx.hash })
      if (tx.status === 'confirmed' || tx.status === 'failed') refresh()
    },
    [refresh, track]
  )

  const settled = result?.status === 'confirmed' || result?.status === 'failed'
  // Recovery only reads the original request. Polls never submit or replace a transfer.
  useEffect(() => {
    if (!entry || settled || busy) return
    const controller = new AbortController()
    let timer: number
    async function poll(request: RequestInfo) {
      const signal = controller.signal
      try {
        const tx = await lookup(request.id, signal)
        if (signal.aborted || lock.current) return
        if (tx) accept(request, tx)
        else setState('missing')
      } catch {
        if (signal.aborted || lock.current) return
        setState('offline')
      }
      timer = window.setTimeout(() => void poll(request), 6000)
    }
    if (!result) void poll(entry)
    else timer = window.setTimeout(() => void poll(entry), 6000)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [entry, settled, busy, accept, !!result])

  const canRetry =
    state === 'missing' && !!entry && !entry.hash && Date.now() - entry.sentAt < retryWindow
  function forget() {
    track(null)
    setResult(null)
    setState('checking')
    warn(null)
  }
  async function submit(address: string) {
    if (lock.current || (entry && !canRetry)) return
    lock.current = true
    setBusy(true)
    warn(null)
    try {
      if (entry) {
        const tx = await lookup(entry.id)
        if (tx) {
          accept(entry, tx)
          return
        }
        if (Date.now() - entry.sentAt >= retryWindow) return
      }
      const request = entry ?? {
        id: crypto.randomUUID(),
        address,
        amount: network.amount + ' ' + network.symbol,
        sentAt: Date.now()
      }
      track(request)
      setState('checking')
      const response = await fetch('/api/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: request.id,
          chain: network.id,
          address: request.address,
          token: token || undefined
        }),
        signal: AbortSignal.timeout(45000)
      })
      const data = await response.json()
      if (response.ok && receipt(data)) {
        accept(request, data)
        return
      }
      if (
        typeof data?.error !== 'string' ||
        response.status === 409 ||
        (response.status >= 500 && !data.code)
      )
        throw Error()
      // A delayed POST might still be queued after an earlier 404. Keep its UUID on retry.
      if (!entry) track(null)
      else setState('missing')
      const code = Object.hasOwn(t.errors, data.code)
        ? (data.code as keyof Messages['errors'])
        : 'unknown'
      warn({
        text: code === 'unknown' && t.language === 'en' ? data.error : t.errors[code],
        retryAt: data.retryAt
      })
      if (['funds', 'unavailable', 'paused'].includes(code)) refresh()
    } catch {
      setState('offline')
      if (!entry && !memory.has(key)) warn({ text: t.errors.unknown })
    } finally {
      lock.current = false
      setBusy(false)
      setToken('')
      resetWidget((n) => n + 1)
    }
  }
  return {
    entry,
    result,
    state,
    busy,
    canRetry,
    submit,
    forget,
    error,
    warn,
    token,
    setToken,
    reset,
    settled
  }
}
