import { cpSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'

// The standalone server changes its cwd. Preserve the operator's original data path.
for (const name of ['.env.local', '.env']) if (existsSync(name)) process.loadEnvFile(name)
if (process.env.DATABASE_PATH && process.env.DATABASE_PATH !== ':memory:') {
  process.env.DATABASE_PATH = resolve(process.env.DATABASE_PATH)
}
process.env.HOSTNAME = process.env.FAUCET_HOST || '127.0.0.1'
process.env.FAUCET_CONFIG_DIR = resolve(process.env.FAUCET_CONFIG_DIR || 'config')
for (const dir of ['public', '.next/static']) {
  cpSync(dir, '.next/standalone/' + dir, { recursive: true })
}
await import('../.next/standalone/server.js')
