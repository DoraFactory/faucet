import { existsSync, lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { z } from 'zod'
import { networksSchema, siteSchema, type Chain } from '../config/schema'
import { validateStorage } from './storage'

export class ConfigurationError extends Error {}

function read<T>(name: string, schema: z.ZodType<T>, live: boolean) {
  const directory = process.env.FAUCET_CONFIG_DIR || join(process.cwd(), 'config')
  const file = join(directory, name + '.json')
  const example = join(directory, name + '.example.json')
  let source: unknown
  try {
    if (live && (!lstatSync(directory).isDirectory() || !lstatSync(file).isFile())) throw Error()
    const useExample = !live && (process.env.FAUCET_USE_EXAMPLES === 'true' || !existsSync(file))
    source = JSON.parse(readFileSync(useExample ? example : file, 'utf8'))
  } catch {
    throw new ConfigurationError('Missing or invalid config/' + name + '.json')
  }
  const result = schema.safeParse(source)
  if (!result.success) {
    // Include schema field names only. A parser's raw input or message may contain a credential.
    const paths = result.error.issues.map((issue) => [name, ...issue.path].join('.'))
    throw new ConfigurationError('Check field(s) in ' + paths.join(', '))
  }
  return result.data
}

function required(name: string) {
  const value = process.env[name]?.trim()
  if (!value) throw new ConfigurationError('Missing server variable ' + name)
  return value
}

function validLiveChain(c: Chain) {
  const rpc = c.rpcEnv ? required(c.rpcEnv) : c.rpc!
  let url: URL
  try {
    url = new URL(rpc)
  } catch {
    throw new ConfigurationError('Invalid RPC URL for ' + c.id)
  }
  if (
    url.protocol !== 'https:' ||
    /(^|\.)example\.(com|org|net)$/.test(url.hostname) ||
    url.username ||
    url.password
  )
    throw new ConfigurationError('Provide a real HTTPS testnet RPC for ' + c.id)
  if (c.type === 'cosmos') {
    if (![12, 15, 18, 21, 24].includes(required(c.wallet.mnemonicEnv).split(/\s+/).length))
      throw new ConfigurationError('Check signing credentials for ' + c.id)
  } else if (!/^0x[\da-f]{64}$/i.test(required(c.wallet.privateKeyEnv)))
    throw new ConfigurationError('Check signing credentials for ' + c.id)
}

export function loadSettings() {
  const { FAUCET_MODE = 'mock', FAUCET_PAUSED = 'false', TRUST_PROXY = 'none' } = process.env
  if (!['mock', 'live'].includes(FAUCET_MODE) || !['true', 'false'].includes(FAUCET_PAUSED))
    throw new ConfigurationError('Check FAUCET_MODE and FAUCET_PAUSED')
  const live = FAUCET_MODE === 'live'
  if (live && process.env.FAUCET_USE_EXAMPLES === 'true')
    throw new ConfigurationError(
      'Live mode requires config/chains.json and config/site.json. Unset FAUCET_USE_EXAMPLES.'
    )
  const { chains: configured, protection } = read('chains', networksSchema, live)
  const chains = configured.filter((c) => c.enabled !== false)
  const site = read('site', siteSchema, live)
  const database = live ? required('DATABASE_PATH') : ':memory:'
  let turnstileHosts: string[] | undefined
  if (live) {
    if (!['railway', 'single-ip'].includes(TRUST_PROXY))
      throw new ConfigurationError('Choose TRUST_PROXY=railway or single-ip')
    if (!validateStorage(database))
      throw new ConfigurationError(
        'Live mode requires persistent storage. Mount a writable volume at /data in containers.'
      )
    if (required('IP_HASH_KEY').length < 32)
      throw new ConfigurationError('IP_HASH_KEY must have at least 32 characters')
    chains.forEach(validLiveChain)
    if (site.features.turnstile) {
      required('TURNSTILE_SECRET_KEY')
      turnstileHosts = required('TURNSTILE_HOSTNAMES')
        .split(',')
        .map((host) => host.trim().toLowerCase())
      if (
        turnstileHosts.some(
          (host) =>
            host.length > 253 ||
            !host.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
        )
      )
        throw new ConfigurationError('Provide exact hostnames in TURNSTILE_HOSTNAMES')
    }
  }
  return {
    mock: !live,
    paused: FAUCET_PAUSED === 'true',
    database,
    protection,
    turnstileHosts,
    railway: live && TRUST_PROXY === 'railway',
    site,
    chains,
    turnstile: live && site.features.turnstile ? required('TURNSTILE_SITE_KEY') : null
  }
}
type Loaded = ReturnType<typeof loadSettings>
export type Settings = Omit<Loaded, 'protection' | 'turnstileHosts'> &
  Partial<Pick<Loaded, 'protection' | 'turnstileHosts'>>
