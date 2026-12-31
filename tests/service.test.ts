import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { protectionSchema, siteSchema, type Chain } from '../src/config/schema'
import { InsufficientFundsError, type Adapter } from '../src/server/adapters'
import { ClaimError, Faucet, visitor } from '../src/server/service'
import type { Settings } from '../src/server/settings'

const headers = new Headers()
const input = { id: 'first', chain: 'alpha', address: 'Alice' }
const from = (ip: string) => new Headers({ 'x-real-ip': ip })

function fixture(protection = protectionSchema.parse({})) {
  const network: Chain = {
    id: 'alpha',
    name: 'Alpha',
    type: 'evm',
    chainId: '555',
    rpcEnv: 'TEST_RPC_URL',
    explorer: 'https://viewer.example.com/tx/{hash}',
    token: { symbol: 'TEST', denom: 'wei', decimals: 6 },
    wallet: { privateKeyEnv: 'TEST_PRIVATE_KEY' },
    claim: { amount: '3.125', dailyBudget: '6.25', maxPerAddress: 1, maxPerIp: 2, cooldownHours: 24 },
    maxGas: 100000,
    maxFeePerGas: '100000000000'
  }
  const settings: Settings = {
    protection,
    site: siteSchema.parse({}),
    chains: [network],
    paused: false,
    mock: false,
    database: ':memory:',
    railway: false,
    turnstile: null
  }
  let nonce = 0
  const adapter = {
    address: 'sender',
    normalize(address: string) {
      if (address === 'invalid') throw new Error('internal validation details')
      return address.toLowerCase()
    },
    balance: vi.fn<Adapter['balance']>().mockResolvedValue(3_124_999n),
    send: vi.fn<Adapter['send']>(async (_address, _amount, signed) => {
      signed('hash-' + ++nonce)
      return 'confirmed'
    }),
    status: vi.fn<Adapter['status']>().mockResolvedValue('pending')
  } satisfies Adapter
  const factory = vi.fn(async () => adapter)
  const faucet = new Faucet(settings, factory)
  return { faucet, settings, adapter, factory }
}

describe('faucet service with an offline signing double', () => {
  let context: ReturnType<typeof fixture>
  beforeEach(() => {
    context = fixture()
  })
  afterEach(() => {
    context.faucet.close()
    vi.restoreAllMocks()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('never publishes a recipient address in live or mock mode', () => {
    const { faucet, settings, factory } = context
    const config = faucet.publicConfig()
    expect(config.networks).toEqual([
      {
        id: 'alpha',
        name: 'Alpha',
        paused: false,
        symbol: 'TEST',
        amount: '3.125',
        hours: 24,
        limit: 1,
        hint: '0x…',
        explorer: settings.chains[0].explorer
      }
    ])
    expect(JSON.stringify(config)).not.toMatch(
      /"(wallet|rpc|rpcEnv|dailyBudget|maxPerIp|database|gas)"|TEST_PRIVATE_KEY/i
    )
    settings.mock = true
    const preview = faucet.publicConfig().networks[0]
    expect(config.networks[0]).not.toHaveProperty('example')
    expect(preview).not.toHaveProperty('example')
    expect(preview.explorer).toBeUndefined()
    expect(factory).not.toHaveBeenCalled()
  })

  it('respects hidden account fields, caches balances and refreshes after a transfer', async () => {
    const { faucet, settings, adapter } = context
    const [a, b] = await Promise.all([faucet.account('alpha'), faucet.account('alpha')])
    expect(a).toMatchObject({ status: 'low', address: 'sender', balance: '3.124999', low: true })
    expect(b).toEqual(a)
    expect(adapter.balance).toHaveBeenCalledTimes(1)
    await faucet.request(input, headers)
    adapter.balance.mockResolvedValue(3_125_000n)
    expect(await faucet.account('alpha')).toMatchObject({ balance: '3.125', low: false })
    settings.site.features.showBalance = settings.site.features.showFaucetAddress = false
    const hidden = await faucet.account('alpha')
    expect(hidden).not.toHaveProperty('address')
    expect(hidden).not.toHaveProperty('balance')
    expect(adapter.balance).toHaveBeenCalledTimes(2)
  })

  it('prevents a transfer while paused, on an unknown chain or to an invalid or own address', async () => {
    const { faucet, settings, adapter, factory } = context
    settings.paused = true
    await expect(faucet.request(input, headers)).rejects.toMatchObject({ code: 503 })
    settings.paused = false
    await expect(faucet.request({ ...input, chain: 'unknown' }, headers)).rejects.toMatchObject({
      code: 404
    })
    expect(factory).not.toHaveBeenCalled()
    for (const address of ['invalid', 'Sender']) {
      await expect(faucet.request({ ...input, address }, headers)).rejects.toMatchObject({ code: 400 })
    }
    expect(adapter.send).not.toHaveBeenCalled()
  })

  it('serializes retries and normalized aliases, with exactly one atomic-unit transfer', async () => {
    const { faucet, adapter } = context
    const results = await Promise.allSettled([
      faucet.request(input, headers),
      faucet.request(input, headers),
      faucet.request({ ...input, id: 'second', address: 'ALICE' }, headers)
    ])
    expect(results).toMatchObject([
      { status: 'fulfilled', value: { status: 'confirmed' } },
      { status: 'fulfilled', value: { status: 'processing' } },
      { status: 'rejected', reason: { code: 429 } }
    ])
    expect(adapter.send).toHaveBeenCalledExactlyOnceWith('alice', 3_125_000n, expect.any(Function))
  })

  it('enforces shared connection limits and an independent per-network budget', async () => {
    const { faucet, settings, adapter } = context
    settings.chains.push({ ...settings.chains[0], id: 'beta', chainId: '556' })
    await faucet.request(input, from('192.0.2.1'))
    await faucet.request({ ...input, id: 'second', address: 'bob' }, from('192.0.2.2'))
    const next = { ...input, id: 'third', address: 'carol' }
    await expect(faucet.request(next, from('192.0.2.3'))).rejects.toThrow(/connection/i)
    settings.chains[0].claim.maxPerIp = 3
    await expect(faucet.request(next, headers)).rejects.toThrow(/budget/i)
    await expect(faucet.request({ ...next, chain: 'beta' }, headers)).resolves.toMatchObject({
      status: 'confirmed'
    })
    expect(adapter.send).toHaveBeenCalledTimes(3)
  })

  it('reconciles an uncertain broadcast by hash, without paying again or polling for each request', async () => {
    const { faucet, adapter } = context
    vi.useFakeTimers({ toFake: ['Date'] })
    adapter.send.mockImplementationOnce(async (_address, _amount, signed) => {
      signed('unknown-result')
      throw new Error('lost receipt')
    })
    const pending = { hash: 'unknown-result', status: 'pending' }
    expect(await faucet.request(input, headers)).toEqual(pending)
    expect(await faucet.status(input.id)).toEqual(pending)
    const next = { ...input, id: 'second', address: 'bob' }
    await expect(faucet.request(next, headers)).rejects.toMatchObject({ code: 429 })
    expect(adapter.status).toHaveBeenCalledExactlyOnceWith('unknown-result')
    expect(adapter.send).toHaveBeenCalledTimes(1)
    adapter.status.mockResolvedValue('confirmed')
    vi.setSystemTime(Date.now() + 5000)
    expect(await faucet.status(input.id)).toMatchObject({
      ...pending,
      status: 'confirmed',
      retryAt: expect.any(Number)
    })
    await expect(faucet.request(input, headers)).resolves.toMatchObject({
      status: 'confirmed',
      hash: pending.hash
    })
    await expect(faucet.request(next, headers)).resolves.toMatchObject({ status: 'confirmed' })
    expect(adapter.send).toHaveBeenCalledTimes(2)
  })

  it('returns safe initialization errors and releases failed transfers without a hash', async () => {
    const { faucet, adapter, factory } = context
    vi.useFakeTimers({ toFake: ['Date'] })
    factory.mockRejectedValueOnce(new Error('internal credential diagnostics'))
    await expect(faucet.ready()).rejects.toMatchObject({
      code: 503,
      message: expect.not.stringContaining('diagnostics')
    })
    vi.setSystemTime(Date.now() + 31000)
    await faucet.ready()
    adapter.send.mockRejectedValueOnce(new InsufficientFundsError())
    await expect(faucet.request(input, headers)).rejects.toMatchObject({ code: 503 })
    await expect(faucet.status(input.id)).resolves.toEqual({ status: 'failed', hash: '' })
    await expect(faucet.request({ ...input, id: 'retry' }, headers)).resolves.toMatchObject({
      status: 'confirmed'
    })
  })

  it('fails health checks and blocks signing when the ledger cannot be read', async () => {
    const { settings, factory, adapter } = context
    const offline = new Faucet(settings, factory)
    offline.close()
    await expect(offline.ready()).rejects.toThrow()
    await expect(offline.request(input, headers)).rejects.toThrow()
    expect(adapter.send).not.toHaveBeenCalled()
  })

  it('identifies in-flight and completed retries by normalized address and never signs twice', async () => {
    const { faucet, adapter, settings } = context
    settings.chains[0].claim.maxPerAddress = 2
    const started = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    adapter.send.mockImplementationOnce(async (_, __, signed) => {
      started.resolve()
      await release.promise
      signed('confirmed-once')
      return 'confirmed'
    })
    const original = faucet.request(input, headers)
    await started.promise
    expect(await faucet.status(input.id)).toEqual({ status: 'processing', hash: '' })
    expect(await faucet.request({ ...input, address: 'ALICE' }, headers)).toMatchObject({
      status: 'processing'
    })
    await expect(faucet.request({ ...input, address: 'bob' }, headers)).rejects.toMatchObject({
      code: 409
    })
    release.resolve()
    const receipt = await original
    expect(await faucet.request(input, headers)).toEqual(receipt)
    await expect(faucet.request({ ...input, address: 'bob' }, headers)).rejects.toMatchObject({
      code: 409
    })
    expect(adapter.send).toHaveBeenCalledTimes(1)
  })

  it('rejects malformed traffic before parsing another request, then clears the penalty', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    context.faucet.close()
    context = fixture(protectionSchema.parse({ failuresPerMinute: 1, failureCooldownSeconds: 60 }))
    const { faucet, adapter } = context
    const read = vi.fn(async () => input)
    await expect(
      faucet.request(async () => {
        throw new ClaimError('invalid', 413)
      }, headers)
    ).rejects.toMatchObject({ code: 413 })
    await expect(faucet.request(read, headers)).rejects.toMatchObject({
      reason: 'rate',
      retryAt: Date.now() + 60_000
    })
    expect(read).not.toHaveBeenCalled()
    vi.setSystemTime(Date.now() + 60_000)
    await faucet.request(read, headers)
    expect(adapter.send).toHaveBeenCalledTimes(1)
  })

  it('charges a reverted fee, accounts for the next estimate, and prevents excess broadcast', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { faucet, settings, adapter } = context
    settings.chains[0].claim.dailyFeeBudget = '6'
    Object.assign(adapter, {
      funds: async () => ({ balance: 7_000_000n, low: false, estimatedFee: 2n })
    })
    const broadcast = vi.fn()
    adapter.send.mockImplementation(async (_, __, signed) => {
      signed('revert-' + broadcast.mock.calls.length, 5n)
      broadcast()
      return 'failed'
    })
    expect(await faucet.request(input, headers)).toMatchObject({ status: 'failed' })
    const retryAt = Date.now() + 86400000
    expect(await faucet.account('alpha')).toMatchObject({ status: 'budget', retryAt })
    await expect(faucet.request({ ...input, id: 'second' }, headers)).rejects.toMatchObject({
      code: 429,
      reason: 'feeBudget'
    })
    expect(broadcast).toHaveBeenCalledTimes(1)
    vi.setSystemTime(retryAt)
    expect(await faucet.account('alpha')).toMatchObject({ status: 'available' })
    expect(await faucet.request({ ...input, id: 'third' }, headers)).toMatchObject({ status: 'failed' })
    expect(broadcast).toHaveBeenCalledTimes(2)
  })

  it('reports the release time for the rolling token budget and refreshes after the window', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { faucet, settings, adapter } = context
    adapter.balance.mockResolvedValue(5_000_000n)
    settings.chains[0].claim.dailyBudget = settings.chains[0].claim.amount
    const retryAt = Date.now() + 86400000
    expect((await faucet.account('alpha')).status).toBe('available')
    await faucet.request(input, headers)
    expect(await faucet.account('alpha')).toMatchObject({ status: 'budget', retryAt })
    vi.setSystemTime(retryAt)
    expect((await faucet.account('alpha')).status).toBe('available')
  })

  it('keeps one stalled RPC from delaying another chain and retries the shared probe', async () => {
    vi.useFakeTimers()
    const { faucet, settings, factory, adapter } = context
    settings.chains.push({ ...settings.chains[0], id: 'beta', chainId: '556' })
    const slow = Promise.withResolvers<typeof adapter>()
    factory.mockImplementationOnce(() => slow.promise)
    adapter.balance.mockResolvedValue(5_000_000n)
    const readiness = faucet.ready()
    await vi.advanceTimersByTimeAsync(2500)
    expect(await readiness).toMatchObject({
      ok: true,
      degraded: true,
      networks: [
        { id: 'alpha', status: 'unavailable' },
        { id: 'beta', status: 'available' }
      ]
    })
    expect(await faucet.request({ ...input, chain: 'beta' }, headers)).toMatchObject({
      status: 'confirmed'
    })
    slow.resolve(adapter)
    expect(await faucet.ready()).toMatchObject({ ok: true, degraded: false })
    expect(factory).toHaveBeenCalledTimes(2)
  })

  it('enforces per-chain pause independently of visibility and halts at stagnant heights', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { faucet, settings, adapter } = context
    const probe = vi.fn().mockResolvedValue(10n)
    Object.assign(adapter, { probe })
    adapter.balance.mockResolvedValue(5_000_000n)
    settings.chains.push({ ...settings.chains[0], id: 'beta', chainId: '556', paused: true })
    expect((await faucet.publicConfig()).networks[1].paused).toBe(true)
    await expect(faucet.request({ ...input, chain: 'beta' }, headers)).rejects.toMatchObject({
      reason: 'paused'
    })
    expect((await faucet.account('alpha')).status).toBe('available')
    vi.setSystemTime(Date.now() + 181_000)
    await expect(faucet.request(input, headers)).rejects.toMatchObject({ reason: 'unavailable' })
    expect(adapter.send).not.toHaveBeenCalled()
    vi.setSystemTime(Date.now() + 31_000)
    probe.mockResolvedValue(11n)
    expect(await faucet.request(input, headers)).toMatchObject({ status: 'confirmed' })
  })

  it('recovers a pending transfer during a global pause, after a failed probe, without logging private data', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { faucet, settings, adapter } = context
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const probe = vi.fn().mockResolvedValue(10n)
    Object.assign(adapter, { probe })
    adapter.send.mockImplementationOnce(async (_, __, signed) => {
      signed('sensitive-hash')
      throw Error('sensitive-rpc')
    })
    await faucet.request(input, headers)
    settings.paused = true
    vi.setSystemTime(Date.now() + 301_000)
    probe.mockRejectedValueOnce(Error('sensitive-endpoint'))
    await faucet.maintain()
    expect(warnings).toHaveBeenCalledWith(
      JSON.stringify({ event: 'faucet_network', chain: 'alpha', status: 'stalled' })
    )
    expect(JSON.stringify(warnings.mock.calls)).not.toMatch(/sensitive|alice/i)
    expect(adapter.status).not.toHaveBeenCalled()
    probe.mockResolvedValue(11n)
    adapter.status.mockResolvedValue('confirmed')
    vi.setSystemTime(Date.now() + 31_000)
    await faucet.maintain()
    expect(adapter.status).toHaveBeenCalledExactlyOnceWith('sensitive-hash')
    expect(await faucet.status(input.id)).toMatchObject({
      status: 'confirmed',
      retryAt: Date.now() + 86400000
    })
    expect(adapter.send).toHaveBeenCalledTimes(1)
  })

  it('trusts only a valid last-hop address in Railway mode, storing a normalized digest', () => {
    const { settings } = context
    expect(visitor(from('192.0.2.1'), settings)).toBe(visitor(headers, settings))
    settings.railway = true
    vi.stubEnv('IP_HASH_KEY', 'z'.repeat(32))
    expect(visitor(from('::ffff:192.0.2.1'), settings)).toBe(visitor(from('192.0.2.1'), settings))
    const hashed = visitor(from('2001:db8::1'), settings)
    expect(hashed).toMatch(/^[0-9a-f]{64}$/)
    expect(visitor(from('2001:0DB8:0:0:0:0:0:1'), settings)).toBe(hashed)
    expect(visitor(from('2001:db8::2'), settings)).not.toBe(hashed)
    for (const h of [
      headers,
      from('bad'),
      from('::1%en0'),
      from('192.0.2.1,192.0.2.2'),
      new Headers({ 'x-forwarded-for': '192.0.2.1' })
    ]) {
      expect(() => visitor(h, settings)).toThrow(ClaimError)
    }
  })

  it('requires a successful Turnstile claim proof and fails closed on verification errors', async () => {
    const { settings, faucet, adapter } = context
    settings.turnstile = 'site'
    settings.turnstileHosts = ['claim.example.com']
    const marker = 'offline-test-value'
    vi.stubEnv('TURNSTILE_SECRET_KEY', marker)
    const verify = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', verify)
    await expect(faucet.request(input, headers)).rejects.toMatchObject({ code: 403 })
    expect(verify).not.toHaveBeenCalled()
    const withProof = { ...input, token: 'challenge' }
    const accepted = { success: true, action: 'claim', hostname: 'claim.example.com' }
    verify
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValueOnce(Response.json(accepted, { status: 500 }))
      .mockResolvedValueOnce(Response.json({ ...accepted, success: false }))
      .mockResolvedValueOnce(Response.json({ ...accepted, action: 'other' }))
      .mockResolvedValueOnce(Response.json({ ...accepted, hostname: 'wrong.example.com' }))
      .mockResolvedValueOnce(Response.json(accepted))
    for (let n = 0; n < 5; n++)
      await expect(faucet.request(withProof, headers)).rejects.toMatchObject({ code: 403 })
    expect(adapter.send).not.toHaveBeenCalled()
    await expect(faucet.request(withProof, headers)).resolves.toMatchObject({ status: 'confirmed' })
    const [url, options] = verify.mock.calls[0]
    expect(url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify')
    expect(options?.method).toBe('POST')
    const form = options?.body as URLSearchParams
    expect(form.get('response')).toBe('challenge')
    expect(form.get('secret')).toBe(marker)
    expect(JSON.stringify(faucet.publicConfig())).not.toContain(marker)
  })
})
