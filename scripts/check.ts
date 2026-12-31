import { existsSync } from 'node:fs'
import { loadSettings, ConfigurationError } from '../src/server/settings'
import { checkConfigFiles } from './config-files'
import { scanFiles } from './security'

function check() {
  const task = process.argv[2]
  if (task === 'init' || task === 'upstream' || task === 'instance') {
    process.env.FAUCET_CONFIG_DIR = checkConfigFiles(process.cwd(), task)
    if (task === 'init') {
      console.log('Existing files preserved. Edit the public JSON, then run pnpm check:instance.')
      return
    }
    process.env.FAUCET_MODE = 'mock'
    process.env.FAUCET_USE_EXAMPLES = String(task === 'upstream')
  } else {
    for (const file of ['.env.local', '.env']) if (existsSync(file)) process.loadEnvFile(file)
  }
  const { site, chains, mock, paused, turnstile } = loadSettings()
  if (task === 'security' || task === 'instance' || task === 'upstream') {
    const names = new Set(
      chains.flatMap((c) => [
        c.rpcEnv,
        c.type === 'cosmos' ? c.wallet.mnemonicEnv : c.wallet.privateKeyEnv
      ])
    )
    const values = Object.entries(process.env)
      .filter(
        ([key]) => names.has(key) || /(MNEMONIC|PRIVATE_KEY|SECRET_KEY|IP_HASH_KEY|_RPC_URL)$/.test(key)
      )
      .map(([, value]) => value || '')
      .filter((v) => v.length >= 12)
    const problems = scanFiles(process.cwd(), values)
    if (
      Object.keys(process.env).some((k) =>
        /^NEXT_PUBLIC_.*(MNEMONIC|PRIVATE_?KEY|SECRET|IP_HASH_KEY|SEED|API_?KEY)/.test(k)
      )
    )
      problems.push('Remove sensitive public environment variables')
    if (problems.length) throw new ConfigurationError(problems.join('\n'))
    console.log(
      'Security scan passed.' +
        (existsSync('.next/static')
          ? ' Included client build.'
          : ' Build before scanning client assets.')
    )
  }
  for (const asset of [site.logo, site.favicon, ...chains.map((c) => c.logo)]) {
    if (asset && !existsSync('public' + asset))
      throw new ConfigurationError('Missing public branding asset: ' + asset)
  }
  if (task === 'deploy') {
    if (!existsSync('.next/static') || !existsSync('.next/standalone/server.js'))
      throw new ConfigurationError('Run pnpm build before deployment checks')
    if (!mock && !turnstile) console.warn('Turnstile is disabled. Enable it for a public faucet.')
    if (!mock) console.log('Start paused and check each network in /api/health before enabling payouts.')
  }
  console.log(
    'Configuration valid: ' +
      chains.length +
      ' network(s), ' +
      (mock ? 'MOCK ONLY (no payouts)' : 'LIVE') +
      (paused ? ', paused' : '')
  )
}
try {
  check()
} catch (error) {
  console.error(
    error instanceof ConfigurationError
      ? error.message
      : 'Check failed. Verify local environment files and project paths.'
  )
  process.exitCode = 1
}
