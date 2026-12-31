import { createHmac } from 'node:crypto'
import { isIP } from 'node:net'
import { NetworkMonitor } from './monitor'
import { Traffic } from './traffic'
import { payout } from './policy'
import { protectionSchema, type Protection } from '../config/schema'
import { FeeLimitError } from './adapters/driver'
import type { AccountInfo, FaucetConfig, Transaction } from '../config/public'
import type { Chain } from '../config/schema'
import { createAdapter, InsufficientFundsError, type Adapter } from './adapters'
import { FeeBudgetError, Ledger } from './ledger'
import { loadSettings, type Settings } from './settings'

export class ClaimError extends Error {
  constructor(
    message: string,
    readonly code = 400,
    readonly reason?: string,
    readonly retryAt?: number
  ) {
    super(message)
    this.name = 'FaucetClaimError'
  }
}
type ClaimInput = { id: string; chain: string; address: string; token?: string }

export function visitor(headers: Headers, settings: Settings) {
  if (!settings.railway) return 'shared'
  const ip = headers.get('x-real-ip')?.trim()
  if (!ip || !isIP(ip) || ip.includes('%'))
    throw new ClaimError('Unable to verify client address.', 403, 'invalid')
  let normalized = isIP(ip) === 6 ? new URL('http://[' + ip + ']').hostname : ip
  const mapped = /^\[::ffff:([0-9a-f]+):([0-9a-f]+)\]$/.exec(normalized)
  if (mapped)
    normalized = mapped
      .slice(1)
      .flatMap((part) => {
        const n = parseInt(part, 16)
        return [n >> 8, n & 255]
      })
      .join('.')
  return createHmac('sha256', process.env.IP_HASH_KEY!).update(normalized).digest('hex')
}

async function verify(token?: string, hosts?: string[]) {
  if (!token || !hosts?.length) return false
  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      cache: 'no-store',
      signal: AbortSignal.timeout(6000),
      body: new URLSearchParams({ secret: process.env.TURNSTILE_SECRET_KEY!, response: token })
    })
    const result = await response.json()
    return (
      response.ok &&
      result.success === true &&
      result.action === 'claim' &&
      typeof result.hostname === 'string' &&
      hosts.includes(result.hostname.toLowerCase())
    )
  } catch {
    return false
  }
}

const limits = {
  address: 'This address has reached its claim limit. Try again after the cooldown.',
  ip: 'Too many requests from this connection. Please try again later.',
  budget: 'The daily token budget has been reached. Please try again later.',
  busy: 'A transaction on this network is awaiting confirmation. Please try again later.',
  duplicate: 'This request has already been processed.'
}

function unavailable() {
  return new ClaimError('Network unavailable. Please try again later.', 503, 'unavailable')
}

export class Faucet {
  private readonly ledger: Ledger
  private readonly monitors = new Map<string, NetworkMonitor>()
  private readonly receipts = new Map<string, { id: string; until: number; value: Promise<void> }>()
  private readonly inflight = new Map<string, { chain: string; address: string }>()
  private readonly traffic: Traffic
  private readonly policy: Protection
  private timer?: ReturnType<typeof setInterval>
  private readonly monitoring = new Set<string>()

  constructor(
    readonly settings: Settings,
    private readonly factory = createAdapter
  ) {
    this.ledger = new Ledger(settings.database)
    this.policy = settings.protection ?? protectionSchema.parse({})
    this.traffic = new Traffic(this.policy)
  }

  private network(id: string) {
    const chain = this.settings.chains.find((c) => c.id === id && c.enabled !== false)
    if (!chain) throw new ClaimError('Unknown network.', 404, 'unknown')
    let monitor = this.monitors.get(id)
    if (!monitor) {
      monitor = new NetworkMonitor(chain, this.policy, this.settings.mock, this.factory)
      this.monitors.set(id, monitor)
    }
    return monitor
  }

  // Startup validates the ledger synchronously. A temporary RPC outage is recoverable.
  start() {
    this.ledger.ping()
    if (this.timer || this.settings.mock) return
    const tick = () => void this.maintain().catch(() => console.error('Faucet maintenance check failed'))
    this.timer = setInterval(tick, this.policy.checkIntervalSeconds * 1000)
    this.timer.unref()
    tick()
  }

  async maintain() {
    this.ledger.ping()
    await Promise.all(
      this.settings.chains.map(async ({ id }) => {
        if (this.monitoring.has(id)) return
        const monitor = this.network(id)
        this.monitoring.add(id)
        try {
          // Continue recovery during a pause, but never trust a failing probe.
          if (this.ledger.pending(id).length) await this.refreshReceipt(monitor)
          await this.account(id)
        } finally {
          this.monitoring.delete(id)
        }
      })
    )
  }

  private async refreshReceipt(monitor: NetworkMonitor) {
    try {
      await this.reconcile(monitor, await monitor.checked())
    } catch {
      monitor.report('receipt_error')
    }
  }

  private async readiness(id: string) {
    // Leave the shared RPC probe running, but bound the HTTP readiness check
    // so a single slow endpoint cannot time out a healthy multi-chain service.
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const deadline = new Promise<AccountInfo>((resolve) => {
        timer = setTimeout(() => resolve({ status: 'unavailable' }), 2500)
      })
      const { status, warning } = await Promise.race([this.account(id), deadline])
      return { id, status, warning }
    } finally {
      clearTimeout(timer)
    }
  }

  async ready() {
    this.ledger.ping()
    const networks = await Promise.all(this.settings.chains.map(({ id }) => this.readiness(id)))
    if (!networks.some((entry) => entry.status !== 'unavailable')) throw unavailable()
    return {
      ok: true,
      degraded: networks.some((entry) => entry.status !== 'available' || entry.warning),
      networks
    }
  }

  close() {
    clearInterval(this.timer)
    this.ledger.close()
  }

  publicConfig(): FaucetConfig {
    const { site, mock, paused, turnstile, chains } = this.settings
    return {
      site,
      mock,
      paused,
      turnstile,
      networks: chains.map((c) => ({
        id: c.id,
        name: c.name,
        logo: c.logo,
        paused: !!c.paused,
        symbol: c.token.symbol,
        amount: c.claim.amount,
        hours: c.claim.cooldownHours,
        limit: c.claim.maxPerAddress,
        hint:
          c.type === 'evm'
            ? '0x…'
            : c.type === 'cosmos'
              ? c.addressPrefix + '1…'
              : '0x… or ' + c.addressPrefix + '1…',
        ...(!mock && c.explorer ? { explorer: c.explorer } : {})
      }))
    }
  }

  async account(id: string): Promise<AccountInfo> {
    const monitor = this.network(id)
    const chain = monitor.chain
    let info: AccountInfo
    try {
      info = await monitor.account(this.settings.site.features, this.ledger)
    } catch {
      info = { status: 'unavailable' }
    }
    const pending = this.ledger.pending(id)[0]
    if (info.status !== 'unavailable') {
      if (this.settings.paused || chain.paused) info.status = 'maintenance'
      else if (pending) info.status = 'pending'
      if (info.status !== 'budget') delete info.retryAt
    }
    if (pending && Date.now() - pending.createdAt >= this.policy.pendingAlertSeconds * 1000) {
      monitor.report('stalled')
    } else monitor.report(info.status === 'available' && info.warning ? 'warning' : info.status!)
    return info
  }

  private async reconcile(monitor: NetworkMonitor, adapter: Adapter) {
    const { id } = monitor.chain
    for (const tx of this.ledger.pending(id)) {
      if (this.inflight.has(tx.id)) continue
      let check = this.receipts.get(id)
      if (!check || check.id !== tx.id || check.until <= Date.now()) {
        const value = adapter.status(tx.hash).then(
          (status) => {
            if (status !== 'pending') {
              this.ledger.finish(tx.id, status)
              monitor.invalidate()
            }
          },
          () => {
            monitor.report('receipt_error')
          }
        )
        check = { id: tx.id, until: Infinity, value }
        this.receipts.set(id, check)
        const entry = check
        try {
          await value
        } finally {
          entry.until = Date.now() + 4000
        }
      } else await check.value
    }
  }

  private result(id: string): Transaction {
    const record = this.ledger.get(id)
    if (!record) {
      if (this.inflight.has(id)) return { status: 'processing', hash: '' }
      throw new ClaimError('Transaction not found.', 404, 'notFound')
    }
    if (record.status === 'reserved') return { status: 'processing', hash: '' }
    const chain = this.settings.chains.find((c) => c.id === record.chain)
    const retryAt =
      chain && record.status === 'confirmed'
        ? this.ledger.retryAt(record.chain, record.address, record.ip, payout(chain))
        : undefined
    return { hash: record.hash ?? '', status: record.status, ...(retryAt ? { retryAt } : {}) }
  }

  async status(id: string): Promise<Transaction> {
    const record = this.ledger.get(id)
    if (record?.status === 'pending') await this.refreshReceipt(this.network(record.chain))
    return this.result(id)
  }

  async request(
    source: ClaimInput | (() => Promise<ClaimInput>),
    headers: Headers
  ): Promise<Transaction> {
    if (this.settings.paused) throw new ClaimError('Claims are temporarily paused.', 503, 'paused')
    const ip = visitor(headers, this.settings)
    const retry = this.traffic.admit(ip)
    if (retry)
      throw new ClaimError('Too many requests. Please wait before retrying.', 429, 'rate', retry)
    try {
      const input = typeof source === 'function' ? await source() : source
      const result = await this.submit(input, ip)
      if (result.status === 'failed') this.traffic.failure(ip)
      return result
    } catch (error) {
      if (error instanceof ClaimError && [400, 403, 404, 409, 413, 415].includes(error.code))
        this.traffic.failure(ip)
      throw error
    }
  }

  private async submit(input: ClaimInput, ip: string) {
    const monitor = this.network(input.chain)
    if (monitor.chain.paused) throw new ClaimError('Claims are temporarily paused.', 503, 'paused')
    let adapter: Adapter
    try {
      adapter = await monitor.checked()
    } catch {
      throw unavailable()
    }
    let address: string
    try {
      address = adapter.normalize(input.address)
    } catch {
      throw new ClaimError('Enter a valid address for this network.', 400, 'invalid')
    }
    if (adapter.address === address)
      throw new ClaimError('Use your own address, not the faucet address.', 400, 'invalid')

    // Install an intent before awaiting verification or a queue slot. Replays
    // with the same UUID must never be queued for a second signature.
    const prior = this.inflight.get(input.id) ?? this.ledger.get(input.id)
    if (prior) {
      if (prior.address !== address || prior.chain !== input.chain)
        throw new ClaimError(limits.duplicate, 409, 'duplicate')
      return this.result(input.id)
    }
    this.inflight.set(input.id, { chain: input.chain, address })
    try {
      if (this.settings.turnstile && !(await verify(input.token, this.settings.turnstileHosts)))
        throw new ClaimError('Verification expired or failed. Please try again.', 403, 'verification')
      return await monitor.queue.run(
        () => this.transfer(monitor, adapter, input.id, ip, address),
        () => new ClaimError('Faucet is busy. Please retry later.', 429, 'busy')
      )
    } finally {
      this.inflight.delete(input.id)
    }
  }

  private async transfer(
    monitor: NetworkMonitor,
    adapter: Adapter,
    id: string,
    ip: string,
    address: string
  ): Promise<Transaction> {
    const chain = monitor.chain
    await this.reconcile(monitor, adapter)
    const policy = payout(chain)
    const decision = this.ledger.reserve({
      id,
      ip,
      address,
      chain: chain.id,
      amount: policy.amount,
      policy
    })
    if (decision !== 'ok') {
      const retryAt = ['address', 'ip', 'budget'].includes(decision)
        ? this.ledger.retryAt(chain.id, address, ip, policy)
        : undefined
      throw new ClaimError(limits[decision], decision === 'duplicate' ? 409 : 429, decision, retryAt)
    }
    let hash = ''
    try {
      const status = await adapter.send(address, policy.amount, (signed, fee = 0n) => {
        this.ledger.signed(id, signed, fee, policy.dailyFeeBudget)
        hash = signed
      })
      if (!hash) throw Error('Missing transaction record')
      if (status !== 'pending') this.ledger.finish(id, status)
      monitor.invalidate()
      return this.result(id)
    } catch (error) {
      monitor.invalidate()
      if (hash) return { hash, status: 'pending' }
      this.ledger.finish(id, 'failed')
      if (error instanceof FeeBudgetError) {
        monitor.report('budget')
        throw new ClaimError('Daily fee budget reached. Please try again later.', 429, 'feeBudget')
      }
      if (error instanceof FeeLimitError)
        throw new ClaimError('Network fees exceed the configured cap.', 503, 'feeBudget')
      if (error instanceof InsufficientFundsError)
        throw new ClaimError('The faucet has insufficient funds. Try again later.', 503, 'funds')
      throw new ClaimError(
        'Unable to prepare this transaction. Please try again later.',
        503,
        'unavailable'
      )
    }
  }
}

// Next.js bundles routes separately. All of them must share the same signing queues.
const runtime = globalThis as typeof globalThis & { testFaucet?: Faucet }
export function faucet() {
  return (runtime.testFaucet ??= new Faucet(loadSettings()))
}
