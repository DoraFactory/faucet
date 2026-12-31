import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

interface Reservation {
  id: string
  chain: string
  address: string
  ip: string
  amount: bigint
  policy: {
    cooldownHours: number
    maxPerAddress: number
    maxPerIp: number
    dailyBudget: bigint
  }
  now?: number
}

type Decision = 'ok' | 'duplicate' | 'busy' | 'address' | 'ip' | 'budget'
type Claim = {
  chain: string
  address: string
  ip: string
  createdAt: number
  settledAt: number | null
  hash: string | null
  status: 'reserved' | 'pending' | 'confirmed' | 'failed'
}

export class FeeBudgetError extends Error {
  constructor() {
    super('Rolling fee budget exceeded')
  }
}

/** One running faucet instance owns this database. All amounts are atomic units. */
export class Ledger {
  private readonly db: DatabaseSync

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(path)
    try {
      this.db.exec(`
        PRAGMA busy_timeout = 5000;
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = FULL;
        CREATE TABLE IF NOT EXISTS claims (
          id TEXT PRIMARY KEY,
          chain TEXT NOT NULL,
          address TEXT NOT NULL,
          ip TEXT NOT NULL,
          amount TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          settled_at INTEGER,
          fee_upper TEXT NOT NULL DEFAULT '0',
          hash TEXT,
          status TEXT NOT NULL CHECK (status IN ('reserved','pending','confirmed','failed')),
          CHECK (status NOT IN ('pending','confirmed') OR (hash IS NOT NULL AND length(hash) > 0))
        ) STRICT;
        CREATE INDEX IF NOT EXISTS claims_window ON claims(chain, created_at);
        CREATE UNIQUE INDEX IF NOT EXISTS claims_in_flight ON claims(chain)
          WHERE status IN ('reserved','pending');
        -- A definite pre-inclusion rejection may be retried with the same signed bytes.
        CREATE UNIQUE INDEX IF NOT EXISTS claims_hash ON claims(chain, hash)
          WHERE status <> 'failed' AND hash IS NOT NULL;
      `)
      this.write(() => {
        // Additive migration. Older finalized rows have only their reservation timestamp.
        const columns = this.db
          .prepare('PRAGMA table_info(claims)')
          .all()
          .map((c) => c.name)
        if (!columns.includes('settled_at'))
          this.db.exec('ALTER TABLE claims ADD COLUMN settled_at INTEGER')
        if (!columns.includes('fee_upper'))
          this.db.exec("ALTER TABLE claims ADD COLUMN fee_upper TEXT NOT NULL DEFAULT '0'")
        this.db.exec(`
          CREATE INDEX IF NOT EXISTS claims_settlement ON claims(chain, COALESCE(settled_at, created_at));
          CREATE INDEX IF NOT EXISTS claims_by_address ON claims(chain, address, COALESCE(settled_at, created_at))
            WHERE status = 'confirmed';
          CREATE INDEX IF NOT EXISTS claims_by_ip ON claims(chain, ip, COALESCE(settled_at, created_at))
            WHERE status = 'confirmed';
          -- An unsigned reservation cannot have been broadcast. Unknown broadcasts remain locked.
          UPDATE claims SET status = 'failed' WHERE status = 'reserved';
        `)
      })
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  ping(): void {
    this.db.prepare('SELECT 1 FROM claims LIMIT 1').get()
  }

  close(): void {
    this.db.close()
  }

  get(id: string): Claim | undefined {
    return this.db
      .prepare(
        `
      SELECT chain, address, ip, hash, status, created_at AS createdAt, settled_at AS settledAt
      FROM claims WHERE id = ?
    `
      )
      .get(id) as Claim | undefined
  }

  pending(chain: string) {
    return this.db
      .prepare(
        "SELECT id, hash, created_at AS createdAt FROM claims WHERE chain = ? AND status = 'pending'"
      )
      .all(chain) as { id: string; hash: string; createdAt: number }[]
  }

  private write<T>(run: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = run()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK')
      throw error
    }
  }

  reserve(input: Reservation): Decision {
    return this.write(() => this.checkAndInsert(input))
  }

  private limitExpiry(
    chain: string,
    field: 'address' | 'ip',
    key: string,
    limit: number,
    window: number,
    now: number
  ) {
    // The Nth newest payment expires exactly when capacity returns, even after a limit reduction.
    const row = this.db
      .prepare(
        `
        SELECT COALESCE(settled_at, created_at) AS paid
        FROM claims WHERE chain = ? AND ${field} = ? AND status = 'confirmed'
          AND COALESCE(settled_at, created_at) > ?
        ORDER BY paid DESC LIMIT 1 OFFSET ?
      `
      )
      .get(chain, key, now - window, limit - 1)
    return row ? Number(row.paid) + window : 0
  }

  /** UTC milliseconds when all applicable confirmed-claim windows have room for another claim. */
  retryAt(
    chain: string,
    address: string,
    ip: string,
    policy: Reservation['policy'] & { amount?: bigint },
    now = Date.now()
  ) {
    const { cooldownHours, maxPerAddress, maxPerIp, amount, dailyBudget } = policy
    const window = cooldownHours * HOUR
    return (
      Math.max(
        this.limitExpiry(chain, 'address', address, maxPerAddress, window, now),
        this.limitExpiry(chain, 'ip', ip, maxPerIp, window, now),
        amount === undefined ? 0 : this.budgetRetryAt(chain, amount, dailyBudget, now)
      ) || undefined
    )
  }

  budgetRetryAt(
    chain: string,
    amount: bigint,
    dailyBudget: bigint,
    now = Date.now(),
    kind: 'tokens' | 'fees' = 'tokens'
  ) {
    // SQLite INTEGER/SUM cannot represent common 18-decimal token budgets.
    const fees = kind === 'fees'
    const history = this.db.prepare(`
      SELECT ${fees ? 'fee_upper' : 'amount'} AS amount, COALESCE(settled_at, created_at) AS paid
      FROM claims WHERE chain = ? AND COALESCE(settled_at, created_at) > ?
        AND ${fees ? 'hash IS NOT NULL' : "status = 'confirmed'"}
      ORDER BY paid DESC
    `)
    let spent = amount
    for (const row of history.iterate(chain, now - DAY)) {
      spent += BigInt(row.amount as string)
      if (spent > dailyBudget) return Number(row.paid) + DAY
    }
    return 0
  }

  private checkAndInsert(input: Reservation): Decision {
    const { id, chain, address, ip, amount, policy, now = Date.now() } = input
    if (amount <= 0n) throw new Error('Claim amount must be positive')
    const window = policy.cooldownHours * HOUR

    this.db
      .prepare(
        `
      DELETE FROM claims WHERE chain = ? AND COALESCE(settled_at, created_at) <= ?
        AND status IN ('confirmed','failed')
    `
      )
      .run(chain, now - Math.max(30 * DAY, window))

    if (this.get(id)) return 'duplicate'
    const active = this.db
      .prepare(
        `
      SELECT 1 FROM claims WHERE chain = ? AND status IN ('reserved','pending')
    `
      )
      .get(chain)
    if (active) return 'busy'

    if (this.limitExpiry(chain, 'address', address, policy.maxPerAddress, window, now)) return 'address'
    if (this.limitExpiry(chain, 'ip', ip, policy.maxPerIp, window, now)) return 'ip'

    if (amount > policy.dailyBudget || this.budgetRetryAt(chain, amount, policy.dailyBudget, now))
      return 'budget'

    this.db
      .prepare(
        `
      INSERT INTO claims (id, chain, address, ip, amount, created_at, status)
      VALUES (?, ?, ?, ?, ?, ?, 'reserved')
    `
      )
      .run(id, chain, address, ip, amount.toString(), now)
    return 'ok'
  }

  feeSpent(chain: string, now = Date.now()): bigint {
    // A reverted transaction can still consume gas. Retain the signed upper bound on failures.
    const rows = this.db.prepare(`
      SELECT fee_upper FROM claims WHERE chain = ? AND hash IS NOT NULL
        AND COALESCE(settled_at, created_at) > ?
    `)
    let total = 0n
    for (const row of rows.iterate(chain, now - DAY)) total += BigInt(row.fee_upper as string)
    return total
  }

  signed(id: string, hash: string, fee = 0n, dailyFeeBudget?: bigint, now = Date.now()): void {
    if (fee < 0n) throw new Error('Negative fee')
    this.write(() => {
      const record = this.get(id)
      if (record?.status !== 'reserved') throw new Error('No unsigned reservation')
      if (dailyFeeBudget !== undefined && this.feeSpent(record.chain, now) + fee > dailyFeeBudget)
        throw new FeeBudgetError()
      const result = this.db
        .prepare(
          `
        UPDATE claims SET status = 'pending', hash = ?, fee_upper = ?
        WHERE id = ? AND status = 'reserved'
      `
        )
        .run(hash, fee.toString(), id)
      if (!result.changes) throw new Error('No unsigned reservation')
    })
  }

  finish(id: string, status: 'confirmed' | 'failed', now = Date.now()): void {
    // Multiple receipt checks must not move an existing settlement window.
    const result = this.db
      .prepare(
        `
      UPDATE claims SET status = ?, settled_at = CASE
        WHEN status IN ('confirmed','failed') THEN settled_at ELSE MAX(created_at, ?) END
      WHERE id = ? AND
        (status = 'pending' OR status = ? OR (status = 'reserved' AND ? = 'failed'))
    `
      )
      .run(status, now, id, status, status)
    if (!result.changes) throw new Error('Invalid claim transition')
  }
}
