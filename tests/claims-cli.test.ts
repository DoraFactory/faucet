import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Ledger } from '../src/server/ledger'

const id = 'aabbccdd-0000-4000-8000-aabbccddeeff'
const hash = '0x' + 'a9'.repeat(32)
const pending = {
  id,
  chain: 'alpha',
  address: 'private-recipient',
  ip: 'private-ip',
  amount: 10n,
  policy: { cooldownHours: 24, maxPerAddress: 1, maxPerIp: 1, dailyBudget: 10n }
}
const resolution = [
  'resolve',
  '--chain',
  pending.chain,
  '--id',
  id,
  '--hash',
  hash,
  '--status',
  'confirmed',
  '--evidence',
  'OPS-1234',
  '--offline-confirmed'
]

describe('offline pending transfer CLI', () => {
  let dir: string
  let filename: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'faucet-cli-'))
    filename = join(dir, 'claims.db')
    const ledger = new Ledger(filename)
    try {
      ledger.reserve(pending)
      ledger.signed(id, hash, 5n)
      ledger.reserve({ ...pending, chain: 'beta', id: 'unsigned' })
    } finally {
      ledger.close()
    }
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  function invoke(args: string[], paused = true) {
    const result = spawnSync(process.execPath, ['scripts/claims.mjs', ...args], {
      env: { NODE_ENV: 'test', DATABASE_PATH: filename, FAUCET_PAUSED: String(paused) },
      encoding: 'utf8'
    })
    expect(result.stdout + result.stderr).not.toMatch(
      /private-recipient|private-ip|operator-private-note/
    )
    return result
  }

  it('lists minimal pending details without releasing an unsigned reservation', () => {
    const { status, stdout } = invoke(['list'], false)
    expect(status).toBe(0)
    expect(JSON.parse(stdout)).toEqual([{ id, chain: 'alpha', hash, ageSeconds: expect.any(Number) }])
    const db = new DatabaseSync(filename, { readOnly: true })
    try {
      expect(db.prepare("SELECT status FROM claims WHERE id='unsigned'").get()?.status).toBe('reserved')
    } finally {
      db.close()
    }
  })

  it('rejects unsafe or mismatched inputs and never reverses a resolution', () => {
    expect(invoke(resolution, false).status).toBe(1)
    expect(invoke(resolution.slice(0, -1)).status).toBe(1)
    expect(invoke(resolution.map((s) => (s === 'alpha' ? 'other' : s))).status).toBe(1)
    expect(invoke(resolution.map((s) => (s === hash ? hash.toUpperCase() : s))).status).toBe(1)
    expect(invoke(resolution.map((s) => (s === 'OPS-1234' ? 'operator-private-note' : s))).status).toBe(
      1
    )
    expect(invoke(resolution).status).toBe(0)
    expect(invoke(resolution.map((s) => (s === 'confirmed' ? 'failed' : s))).status).toBe(1)
    const db = new DatabaseSync(filename, { readOnly: true })
    try {
      expect(db.prepare("SELECT status FROM claims WHERE id='unsigned'").get()?.status).toBe('reserved')
      const record = db.prepare('SELECT status, settled_at, fee_upper FROM claims WHERE id=?').get(id)
      expect(record).toEqual({ status: 'confirmed', settled_at: expect.any(Number), fee_upper: '5' })
      expect(db.prepare('SELECT * FROM claim_resolutions').all()).toEqual([
        {
          id,
          chain: 'alpha',
          hash,
          status: 'confirmed',
          evidence: 'OPS-1234',
          resolved_at: record?.settled_at
        }
      ])
    } finally {
      db.close()
    }
  })

  it('keeps pending status when the audit write fails', () => {
    const db = new DatabaseSync(filename)
    try {
      db.exec('CREATE TABLE claim_resolutions (unavailable TEXT)')
      expect(invoke(resolution).status).toBe(1)
      expect(db.prepare('SELECT status FROM claims WHERE id=?').get(id)?.status).toBe('pending')
    } finally {
      db.close()
    }
  })
})
