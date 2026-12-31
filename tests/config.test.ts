import { mkdtempSync, writeFileSync, rmSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it, describe, expect, vi, afterEach, beforeEach } from 'vitest'
import networks from '../config/chains.example.json'
import siteExample from '../config/site.example.json'
import { atomic, display } from '../src/config/amount'
import { networkDescription } from '../src/config/public'
import { networksSchema, siteSchema } from '../src/config/schema'
import { validateStorage, validDataMount } from '../src/server/storage'
import { loadSettings } from '../src/server/settings'
import { foreground, themeVars } from '../src/components/theme'

it('supports precise fractional token conversions and rejects rounding, overflow and nonpositive payouts', () => {
  for (const [n, d] of [
    ['0.000000000000000001', 18],
    ['999999999999999999999', 0],
    ['1234.56', 6]
  ] as const)
    expect(display(atomic(n, d), d)).toBe(n)
  for (const n of ['0', '0.0', '-1', '1e3', '0.0000001', '01', '1.', '999'.repeat(26)])
    expect(() => atomic(n, 6)).toThrow()
})

it('merges brand defaults and chooses readable action text', () => {
  const site = siteSchema.parse({ theme: { primary: '#251152' } })
  expect(themeVars(site)['--on-primary']).toBe('#FFFFFF')
  expect(foreground('#ff6600', '#FFFFFF')).toBe('#000000')
  expect(site.features.showBalance).toBe(true)
  for (const invalid of [
    { theme: { primary: 'red;display:none' } },
    { logo: '/branding/../oops.svg' },
    { links: { website: 'javascript:alert(1)' } },
    { links: { github: 'https://user:pass@example.org' } },
    { html: 'bad' }
  ])
    expect(siteSchema.safeParse(invalid).success).toBe(false)
})

it('formats the site description using only the selected network’s public name and token symbol', () => {
  const network = { name: 'Orbit Testnet', symbol: 'ORB' }
  const description = siteSchema.parse({}).description
  expect(description).toBe(siteExample.description)
  expect(networkDescription(description, network)).toBe(
    'Get ORB tokens for transactions on Orbit Testnet.'
  )
  expect(networkDescription('Claim test tokens here.', network)).toBe('Claim test tokens here.')
  expect(networkDescription('{network} 领取 {symbol}，仅限 {network}。', network)).toBe(
    'Orbit Testnet 领取 ORB，仅限 Orbit Testnet。'
  )
  expect(networkDescription('{network} {id}', { ...network, name: '$& {symbol}' })).toBe(
    '$& {symbol} {id}'
  )
})

it('rejects bad endpoints, public key references, duplicate network aliases, excessive precision and unbounded policies', () => {
  const [cosmos, evm] = networks.chains
  const check = (...chains: unknown[]) => networksSchema.safeParse({ chains }).success
  expect(check(cosmos, evm)).toBe(true)
  expect(check(cosmos, { ...cosmos, id: 'alt' })).toBe(false)
  expect(check(evm, { ...evm, type: 'ethermint', id: 'new', addressPrefix: 'alias' })).toBe(false)
  for (const patch of [
    { rpc: 'oops' },
    { rpcEnv: 'RPC_URL' },
    { explorer: 'https://example.org/missing' },
    { explorer: 'bad' },
    { wallet: { mnemonicEnv: 'NEXT_PUBLIC_BAD' } },
    { wallet: { privateKey: '' } },
    { claim: { ...cosmos.claim, amount: '0.0000001' } },
    { claim: { ...cosmos.claim, dailyBudget: '1' } },
    { claim: { ...cosmos.claim, maxPerIp: 0 } }
  ])
    expect(check({ ...cosmos, ...patch })).toBe(false)
})

describe('startup settings', () => {
  let root: string
  function put(name: string, data: unknown) {
    writeFileSync(join(root, name + '.json'), JSON.stringify(data))
  }
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'test-faucet-'))
    for (const name of ['site', 'chains'])
      copyFileSync('config/' + name + '.example.json', join(root, name + '.example.json'))
    vi.stubEnv('FAUCET_CONFIG_DIR', root)
    for (const key of [
      'TURNSTILE_SECRET_KEY',
      'RAILWAY_PROJECT_ID',
      'RAILWAY_ENVIRONMENT_ID',
      'RAILWAY_VOLUME_MOUNT_PATH',
      'FAUCET_CONTAINER'
    ])
      vi.stubEnv(key, undefined)
    vi.stubEnv('FAUCET_MODE', 'mock')
    vi.stubEnv('FAUCET_USE_EXAMPLES', 'false')
    vi.stubEnv('FAUCET_PAUSED', 'false')
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(root, { recursive: true, force: true })
  })
  it('keeps mock claims in memory and supports a customized single network', () => {
    put('chains', { chains: [networks.chains[1]] })
    put('site', { name: 'Custom', features: { turnstile: true } })
    expect(loadSettings()).toMatchObject({
      mock: true,
      database: ':memory:',
      turnstile: null,
      site: { name: 'Custom' },
      chains: [{ id: 'orbit' }]
    })
    vi.stubEnv('FAUCET_USE_EXAMPLES', 'true')
    expect(loadSettings().chains).toHaveLength(3)
  })
  it('never silently accepts live defaults, missing secrets, insecure proxy settings, or ambiguous mode names', () => {
    vi.stubEnv('FAUCET_MODE', 'LIVE')
    expect(() => loadSettings()).toThrow(/FAUCET_MODE/)
    vi.stubEnv('FAUCET_MODE', 'live')
    vi.stubEnv('FAUCET_USE_EXAMPLES', 'true')
    expect(() => loadSettings()).toThrow(/chains.json/)
    vi.stubEnv('FAUCET_USE_EXAMPLES', 'false')
    put('chains', { chains: [networks.chains[1]] })
    expect(() => loadSettings()).toThrow(/site.json/)
    put('site', {})
    vi.stubEnv('DATABASE_PATH', '/data/faucet.db')
    vi.stubEnv('TRUST_PROXY', 'none')
    expect(() => loadSettings()).toThrow(/TRUST_PROXY/)
    vi.stubEnv('TRUST_PROXY', 'railway')
    vi.stubEnv('IP_HASH_KEY', 'q'.repeat(32))
    vi.stubEnv('ORBIT_RPC_URL', 'https://rpc.example.com')
    expect(() => loadSettings()).toThrow(/real HTTPS/)
    vi.stubEnv('ORBIT_RPC_URL', 'https://offline.invalid')
    vi.stubEnv('ORBIT_PRIVATE_KEY', undefined)
    expect(() => loadSettings()).toThrow(/ORBIT_PRIVATE_KEY/)
    vi.stubEnv('ORBIT_PRIVATE_KEY', '0x' + '1'.repeat(64))
    expect(() => loadSettings()).toThrow(/TURNSTILE_SECRET_KEY/)
    vi.stubEnv('TURNSTILE_SECRET_KEY', 'dummy')
    vi.stubEnv('TURNSTILE_SITE_KEY', 'site')
    vi.stubEnv('TURNSTILE_HOSTNAMES', '*.example.com')
    expect(() => loadSettings()).toThrow(/TURNSTILE_HOSTNAMES/)
    vi.stubEnv('TURNSTILE_HOSTNAMES', 'test.example.com, QA.example.com')
    expect(loadSettings().turnstileHosts).toEqual(['test.example.com', 'qa.example.com'])
    vi.stubEnv('FAUCET_PAUSED', 'true')
    expect(loadSettings()).toMatchObject({ mock: false, paused: true, railway: true })
  })
  it('never returns invalid configuration values in parsing errors', () => {
    put('chains', { chains: [{ ...networks.chains[0], rpc: 'sensitive-example-value' }] })
    expect(() => loadSettings()).toThrow(/chains.0.rpc/)
    expect(() => loadSettings()).not.toThrow(/sensitive-example-value/)
  })
})

it('requires the expected persistent volume in live container environments', () => {
  const entry = '509 318 254:1 /docker/vol /data rw,relatime - ext4 /dev/vda1 rw'
  expect(validDataMount(entry)).toBe(true)
  for (const invalid of [
    entry.replace('rw,', 'ro,'),
    entry.replace('/data ', '/app/data '),
    entry.replace('ext4', 'tmpfs'),
    ''
  ])
    expect(validDataMount(invalid)).toBe(false)
  try {
    vi.stubEnv('RAILWAY_PROJECT_ID', 'fake')
    vi.stubEnv('RAILWAY_VOLUME_MOUNT_PATH', '/other')
    expect(validateStorage('/data/faucet.db')).toBe(false)
    vi.stubEnv('RAILWAY_VOLUME_MOUNT_PATH', '/data')
    expect(validateStorage('./data/faucet.db')).toBe(false)
    expect(validateStorage('/data/../tmp/faucet.db')).toBe(false)
  } finally {
    vi.unstubAllEnvs()
  }
})

it('validates operational settings and preserves prior configs with safer defaults', () => {
  const c = networks.chains[0]
  const app = siteSchema.parse({ language: 'zh-CN' })
  expect(app.title).toBe('测试网水龙头')
  expect(app.features.turnstile).toBe(true)
  expect(app.refresh.balanceSeconds).toBe(60)
  expect(siteSchema.safeParse({ refresh: { balanceSeconds: 1 } }).success).toBe(false)
  for (const bad of [
    { chains: [{ ...c, enabled: false }] },
    { chains: [c], protection: { staleBlockSeconds: 30, checkIntervalSeconds: 30 } },
    { chains: [c], protection: { requestsPerMinute: 0 } },
    { chains: [{ ...c, claim: { ...c.claim, minimumReserve: '-1' } }] },
    { chains: [{ ...c, claim: { ...c.claim, dailyFeeBudget: '1' } }] },
    { chains: [{ ...networks.chains[1], confirmations: 0 }] }
  ])
    expect(networksSchema.safeParse(bad).success).toBe(false)
})
