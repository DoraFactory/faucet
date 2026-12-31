import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FeeBudgetError, Ledger } from '../src/server/ledger'

const hour = 3_600_000
const day = 24 * hour
const amount = 10n ** 20n + 1n
const policy = { cooldownHours: 6, maxPerAddress: 1, maxPerIp: 2, dailyBudget: amount * 2n }
const claim = {
  id: 'one',
  chain: 'alpha',
  address: 'alice',
  ip: 'ip-hash',
  amount,
  policy,
  now: 0
}

describe('Ledger', () => {
  let directory: string
  let filename: string
  let ledger: Ledger

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'faucet-ledger-'))
    filename = join(directory, 'data', 'faucet.db')
    ledger = new Ledger(filename)
  })
  afterEach(() => {
    ledger.close()
    rmSync(directory, { recursive: true, force: true })
  })

  function confirm(input: typeof claim) {
    expect(ledger.reserve(input)).toBe('ok')
    ledger.signed(input.id, 'hash-' + input.id)
    ledger.finish(input.id, 'confirmed', input.now)
  }

  it('enforces rolling address and IP limits separately on each chain', () => {
    confirm(claim)
    expect(ledger.reserve({ ...claim, id: 'two', ip: 'other', now: 6 * hour - 1 })).toBe('address')
    confirm({ ...claim, id: 'two', address: 'bob', now: hour })
    expect(ledger.reserve({ ...claim, id: 'three', address: 'carol', now: 2 * hour })).toBe('ip')
    confirm({ ...claim, id: 'four', chain: 'beta', now: 2 * hour })
    // Quotas reset exactly at the boundary. The budget is still active.
    expect(ledger.reserve({ ...claim, id: 'five', now: 6 * hour })).toBe('budget')
  })

  it('counts actual atomic units without floating point or int64 overflow for 24 hours', () => {
    confirm(claim)
    const next = { ...claim, id: 'two', address: 'bob', amount: amount + 1n }
    expect(ledger.reserve({ ...next, now: day - 1 })).toBe('budget')
    confirm({ ...next, now: day })
    expect(
      ledger.reserve({
        ...claim,
        id: 'three',
        ip: 'other',
        now: day + 1,
        amount: amount - 1n
      })
    ).toBe('ok')
  })

  it('keeps longer cooldowns active after the rolling budget has reset', () => {
    const first = { ...claim, policy: { ...policy, cooldownHours: 720, dailyBudget: amount } }
    confirm(first)
    expect(ledger.reserve({ ...first, id: 'two', now: 30 * day - 1 })).toBe('address')
    confirm({ ...first, id: 'two', now: 30 * day })
  })

  it('admits only one in-flight request per chain even with interleaved clients', async () => {
    const other = new Ledger(filename)
    try {
      const results = await Promise.all(
        Array.from({ length: 12 }, async (_, index) => {
          await Promise.resolve()
          return (index % 2 ? ledger : other).reserve({ ...claim, id: String(index) })
        })
      )
      expect(results.filter((result) => result === 'ok')).toHaveLength(1)
      expect(results.filter((result) => result === 'busy')).toHaveLength(11)
      expect(ledger.reserve({ ...claim, id: '0' })).toBe('duplicate')
      expect(ledger.reserve({ ...claim, id: '0', chain: 'beta' })).toBe('duplicate')
      expect(ledger.reserve({ ...claim, id: 'other', chain: 'beta' })).toBe('ok')
    } finally {
      other.close()
    }
  })

  it('frees unsigned reservations on restart but never broadcasts them afterwards', () => {
    expect(ledger.reserve(claim)).toBe('ok')
    ledger.close()
    ledger = new Ledger(filename)
    expect(ledger.get(claim.id)?.status).toBe('failed')
    expect(() => ledger.signed(claim.id, 'late')).toThrow()
    confirm({ ...claim, id: 'two' })
  })

  it('retains pending transactions until a definite result, even across a restart', () => {
    ledger.reserve(claim)
    ledger.signed(claim.id, 'tx')
    ledger.close()
    ledger = new Ledger(filename)
    ledger.ping()
    expect(ledger.pending('beta')).toEqual([])
    expect(ledger.pending('alpha')).toEqual([{ id: claim.id, hash: 'tx', createdAt: 0 }])
    expect(ledger.reserve({ ...claim, id: 'two', now: 31 * day })).toBe('busy')
    ledger.finish(claim.id, 'failed', 31 * day)
    expect(ledger.get(claim.id)).toEqual({
      chain: 'alpha',
      hash: 'tx',
      status: 'failed',
      address: claim.address,
      ip: claim.ip,
      createdAt: 0,
      settledAt: 31 * day
    })
    expect(ledger.pending('alpha')).toEqual([])
    expect(ledger.reserve({ ...claim, id: 'two', now: 31 * day })).toBe('ok')
    expect(ledger.get(claim.id)?.status).toBe('failed')
    ledger.finish('two', 'failed', 31 * day)
    expect(ledger.reserve({ ...claim, id: 'three', now: 61 * day })).toBe('ok')
    expect(ledger.get(claim.id)).toBeUndefined()
  })

  it('rejects state reversals and replays, while failures free quotas', () => {
    expect(ledger.reserve(claim)).toBe('ok')
    expect(() => ledger.finish(claim.id, 'confirmed')).toThrow()
    expect(() => ledger.signed(claim.id, '')).toThrow()
    ledger.signed(claim.id, 'tx')
    expect(() => ledger.signed(claim.id, 'new-hash')).toThrow()
    ledger.finish(claim.id, 'failed')
    expect(ledger.reserve(claim)).toBe('duplicate')
    expect(ledger.reserve({ ...claim, id: 'two' })).toBe('ok')
    ledger.signed('two', 'tx')
    ledger.finish('two', 'confirmed')
    ledger.finish('two', 'confirmed')
    expect(() => ledger.finish('two', 'failed')).toThrow()
    expect(ledger.get('two')?.status).toBe('confirmed')
    expect(ledger.reserve({ ...claim, id: 'three', address: 'bob' })).toBe('ok')
    expect(() => ledger.signed('three', 'tx')).toThrow()
    ledger.finish('three', 'failed')
    confirm({ ...claim, id: 'four', address: 'bob' })
  })

  it('propagates database errors and rolls back cleanup and reservation together', () => {
    confirm(claim)
    const db = new DatabaseSync(filename)
    try {
      db.exec(`CREATE TRIGGER stop_writes BEFORE INSERT ON claims
        BEGIN SELECT RAISE(ABORT, 'write failed'); END`)
      const next = { ...claim, id: 'two', now: 31 * day }
      expect(() => ledger.reserve(next)).toThrow('write failed')
      expect(ledger.get('one')?.status).toBe('confirmed')
      expect(ledger.get('two')).toBeUndefined()
      db.exec('DROP TRIGGER stop_writes')
      confirm(next)
    } finally {
      db.close()
    }
  })

  it('counts long-pending transfers from settlement and keeps the first definitive timestamp', () => {
    ledger.reserve(claim)
    ledger.signed(claim.id, 'receipt', 19n, 20n, 0)
    ledger.finish(claim.id, 'confirmed', 31 * day)
    ledger.finish(claim.id, 'confirmed', 32 * day)
    expect(ledger.get(claim.id)?.settledAt).toBe(31 * day)
    expect(ledger.feeSpent('alpha', 31 * day)).toBe(19n)
    expect(ledger.reserve({ ...claim, id: 'two', now: 31 * day + 1 })).toBe('address')
    expect(ledger.retryAt('alpha', claim.address, claim.ip, policy, 31 * day)).toBe(31 * day + 6 * hour)
    expect(ledger.retryAt('alpha', claim.address, claim.ip, policy, 31 * day + 6 * hour)).toBeUndefined()
    expect(ledger.feeSpent('alpha', 32 * day)).toBe(0n)
    expect(ledger.reserve({ ...claim, id: 'two', now: 32 * day })).toBe('ok')
  })

  it('returns the latest of overlapping address, IP and exact daily budget release times', () => {
    const looser = { ...policy, maxPerAddress: 3, maxPerIp: 3, dailyBudget: amount * 4n }
    for (let i = 0; i < 3; i++) {
      confirm({ ...claim, id: String(i), policy: looser, now: i * hour })
    }
    const earliest = (address: string, ip: string, now: number) =>
      ledger.retryAt('alpha', address, ip, policy, now)
    expect(earliest(claim.address, claim.ip, 2 * hour)).toBe(8 * hour)
    expect(earliest('unrelated', claim.ip, 2 * hour)).toBe(7 * hour)
    expect(earliest('unrelated', claim.ip, 7 * hour)).toBeUndefined()
    const next = { ...policy, amount: amount + 1n }
    expect(ledger.retryAt('alpha', claim.address, claim.ip, next, 2 * hour)).toBe(day + 2 * hour)
    expect(ledger.retryAt('alpha', claim.address, claim.ip, next, day + 2 * hour)).toBeUndefined()
  })

  it('atomically caps signed fees including reverted payments without spending on unsigned failures', () => {
    const cap = amount + 3n
    ledger.reserve(claim)
    ledger.signed(claim.id, 'hash1', amount, cap, 0)
    ledger.finish(claim.id, 'failed', 1)
    ledger.close()
    ledger = new Ledger(filename)
    expect(ledger.feeSpent('beta', 2)).toBe(0n)
    expect(ledger.feeSpent('alpha', 2)).toBe(amount)
    expect(ledger.reserve({ ...claim, id: 'second', now: 2 })).toBe('ok')
    expect(() => ledger.signed('second', 'hash2', 4n, cap, 2)).toThrow(FeeBudgetError)
    expect(ledger.get('second')).toMatchObject({ status: 'reserved', hash: null })
    ledger.finish('second', 'failed', 3)
    expect(ledger.pending('alpha')).toEqual([])
    expect(ledger.feeSpent('alpha', 4)).toBe(amount)
    expect(ledger.reserve({ ...claim, id: 'third', now: 4 })).toBe('ok')
    ledger.signed('third', 'hash3', 3n, cap, 4)
    ledger.finish('third', 'confirmed', 5)
    expect(ledger.feeSpent('alpha', day)).toBe(cap)
    expect(ledger.feeSpent('alpha', day + 1)).toBe(3n)
    expect(ledger.feeSpent('alpha', day + 5)).toBe(0n)
  })

  it('upgrades old claim tables in place and retains past quotas and pending locks', () => {
    ledger.close()
    const db = new DatabaseSync(filename)
    try {
      db.exec(`
        DROP TABLE claims;
        CREATE TABLE claims (id TEXT PRIMARY KEY, chain TEXT NOT NULL, address TEXT NOT NULL,
          ip TEXT NOT NULL, amount TEXT NOT NULL, created_at INTEGER NOT NULL, hash TEXT, status TEXT NOT NULL) STRICT;
        INSERT INTO claims VALUES ('old', 'alpha', 'alice', 'ip-hash', '4', 0, 'old-hash', 'confirmed');
        INSERT INTO claims VALUES ('in-flight', 'beta', 'alice', 'ip-hash', '4', 1, 'pending-hash', 'pending');
      `)
    } finally {
      db.close()
    }
    ledger = new Ledger(filename)
    expect(ledger.reserve({ ...claim, now: 1 })).toBe('address')
    expect(ledger.retryAt('alpha', claim.address, claim.ip, policy, 1)).toBe(6 * hour)
    expect(ledger.feeSpent('alpha', 1)).toBe(0n)
    expect(ledger.pending('beta')).toEqual([{ id: 'in-flight', hash: 'pending-hash', createdAt: 1 }])
    expect(ledger.reserve({ ...claim, chain: 'beta', now: 1 })).toBe('busy')
  })
})
