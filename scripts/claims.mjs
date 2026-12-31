import { lstatSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { parseArgs } from 'node:util'

// This offline tool must not construct Ledger. Opening it for normal service
// would run migrations and mark interrupted unsigned reservations as failed.
const help = `Set DATABASE_PATH to an existing faucet database.
  pnpm claims list
  pnpm claims resolve --chain CHAIN --id UUID --hash HASH --status confirmed|failed --evidence OPS-1234 --offline-confirmed

Before resolving, pause payouts, stop every service using this ledger, back up
the volume and verify the outcome independently. Set FAUCET_PAUSED=true.
--offline-confirmed attests to those checks. A missing receipt is inconclusive.
--evidence must reference the operator's incident ticket, never a private URL.`

function argumentsForResolution() {
  const { values: v, tokens } = parseArgs({
    args: process.argv.slice(3),
    tokens: true,
    options: {
      chain: { type: 'string' },
      id: { type: 'string' },
      hash: { type: 'string' },
      status: { type: 'string' },
      evidence: { type: 'string' },
      'offline-confirmed': { type: 'boolean' }
    }
  })
  if (
    tokens.length !== 6 ||
    !v['offline-confirmed'] ||
    process.env.FAUCET_PAUSED !== 'true' ||
    !/^[a-z0-9][a-z0-9-]{0,39}$/.test(v.chain ?? '') ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v.id ?? '') ||
    !/^(?:0x)?[0-9a-f]{64}$/i.test(v.hash ?? '') ||
    !['confirmed', 'failed'].includes(v.status) ||
    !/^[A-Z][A-Z0-9]{1,15}-[1-9]\d{0,11}$/.test(v.evidence ?? '')
  )
    throw new Error()
  return v
}

function resolve(db, { chain, id, hash, status, evidence }) {
  db.exec('PRAGMA synchronous = FULL; BEGIN IMMEDIATE')
  try {
    const now = Date.now()
    const result = db
      .prepare(
        `
      UPDATE claims SET status = ?, settled_at = MAX(created_at, ?)
      WHERE id = ? AND chain = ? AND hash = ? AND status = 'pending'
    `
      )
      .run(status, now, id, chain, hash)
    if (result.changes !== 1) throw new Error()
    // Keep the audit trail independent of the normal claim retention window.
    db.exec(`CREATE TABLE IF NOT EXISTS claim_resolutions (
      id TEXT NOT NULL, chain TEXT NOT NULL, hash TEXT NOT NULL,
      status TEXT NOT NULL, evidence TEXT NOT NULL, resolved_at INTEGER NOT NULL
    ) STRICT`)
    db.prepare(
      `INSERT INTO claim_resolutions (id, chain, hash, status, evidence, resolved_at)
      VALUES (?, ?, ?, ?, ?, ?)`
    ).run(id, chain, hash, status, evidence, now)
    db.exec('COMMIT')
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
  console.log('Pending claim marked ' + status + '. No transfer was sent.')
}

function run() {
  const command = process.argv[2]
  if (!command || command === '--help') return console.log(help)
  const list = command === 'list' && process.argv.length === 3
  if (!list && command !== 'resolve') throw new Error()
  const resolution = list ? undefined : argumentsForResolution()
  const path = process.env.DATABASE_PATH
  if (!path || !lstatSync(path).isFile()) throw new Error()
  const db = new DatabaseSync(path, { readOnly: list })
  try {
    if (resolution) return resolve(db, resolution)
    const pending = db
      .prepare(
        `
      SELECT id, chain, hash, MAX(0, (? - created_at) / 1000) AS ageSeconds
      FROM claims WHERE status = 'pending' ORDER BY created_at
    `
      )
      .all(Date.now())
    console.log(JSON.stringify(pending))
  } finally {
    db.close()
  }
}

try {
  run()
} catch {
  console.error(
    'Claim operation refused. Check the database, pause state, arguments and exact pending record. See --help.'
  )
  process.exitCode = 1
}
