import type { Protection } from '../config/schema'

type Bucket = { requests: number[]; failures: number[]; blockedUntil: number }

// Limits attempts independently of the ledger's successful-payout quotas.
// Keys are opaque visitor digests. Bound both key count and per-key history.
export class Traffic {
  private readonly buckets = new Map<string, Bucket>()
  private sweepAt = 0

  constructor(private readonly limits: Protection) {}

  admit(key: string, now = Date.now()): number | undefined {
    if (now >= this.sweepAt) {
      for (const [id, bucket] of this.buckets) {
        if (
          bucket.blockedUntil <= now &&
          (bucket.requests.at(-1) ?? 0) <= now - 60000 &&
          (bucket.failures.at(-1) ?? 0) <= now - 60000
        )
          this.buckets.delete(id)
      }
      this.sweepAt = now + 30000
    }
    let bucket = this.buckets.get(key)
    if (!bucket) {
      if (this.buckets.size >= 10000) return this.sweepAt
      bucket = { requests: [], failures: [], blockedUntil: 0 }
      this.buckets.set(key, bucket)
    }
    if (bucket.blockedUntil > now) return bucket.blockedUntil
    const hits = bucket.requests
    while (hits.length && hits[0] <= now - 60000) hits.shift()
    if (hits.length >= this.limits.requestsPerMinute) return hits[0] + 60000
    hits.push(now)
  }

  failure(key: string, now = Date.now()) {
    const bucket = this.buckets.get(key)
    if (!bucket || bucket.blockedUntil > now) return
    const hits = bucket.failures
    while (hits.length && hits[0] <= now - 60000) hits.shift()
    hits.push(now)
    if (hits.length >= this.limits.failuresPerMinute) {
      bucket.blockedUntil = now + this.limits.failureCooldownSeconds * 1000
      hits.length = 0
    }
  }
}

// One active writer per chain. Expired waiters are removed before they can sign.
export class SigningQueue {
  private active = false
  private readonly waiting: Array<() => void> = []
  constructor(private readonly limits: Protection) {}

  async run<T>(operation: () => Promise<T>, busy: () => Error): Promise<T> {
    if (this.active) {
      if (this.waiting.length + 1 >= this.limits.maxQueuePerChain) throw busy()
      await new Promise<void>((resolve, reject) => {
        const start = () => {
          clearTimeout(timer)
          resolve()
        }
        const timer = setTimeout(() => {
          this.waiting.splice(this.waiting.indexOf(start), 1)
          reject(busy())
        }, this.limits.maxQueueWaitSeconds * 1000)
        this.waiting.push(start)
      })
    }
    this.active = true
    try {
      return await operation()
    } finally {
      const next = this.waiting.shift()
      if (next) next()
      else this.active = false
    }
  }
}
