import { display } from '../config/amount'
import type { AccountInfo, NetworkStatus } from '../config/public'
import type { Chain, Protection, Site } from '../config/schema'
import type { Adapter, createAdapter } from './adapters'
import { payout } from './policy'
import type { Ledger } from './ledger'
import { SigningQueue } from './traffic'

type Status = NetworkStatus | 'warning' | 'stalled' | 'receipt_error'
type Reading = { balance: bigint; low: boolean; updatedAt: number; exhausted: boolean; retryAt: number }

export class NetworkMonitor {
  readonly queue: SigningQueue
  private adapter?: Promise<Adapter>
  private probe?: { until: number; value: Promise<Adapter> }
  private tip?: { height: bigint; changed: number }
  private balance?: { until: number; value: Promise<Reading> }
  private lastEvent?: Status
  private nextRetry = 0

  constructor(
    readonly chain: Chain,
    readonly limits: Protection,
    private mock: boolean,
    private factory: typeof createAdapter
  ) {
    this.queue = new SigningQueue(limits)
  }

  // No exceptions, URLs, wallet addresses, hashes or client IDs in logs.
  report(status: Status) {
    if (this.lastEvent === status || this.mock) return
    const prior = this.lastEvent
    this.lastEvent = status
    if (!prior && status === 'available') return
    const warn = ['low', 'warning', 'unavailable', 'stalled', 'receipt_error', 'budget'].includes(status)
    if (warn || (prior && !['pending', 'available'].includes(prior))) {
      const log = warn ? console.warn : console.info
      log(JSON.stringify({ event: 'faucet_network', chain: this.chain.id, status }))
    }
  }

  connect() {
    if (!this.adapter) {
      if (this.nextRetry > Date.now()) throw Error('Connection unavailable')
      this.adapter = this.factory(this.chain, this.mock).catch(() => {
        this.adapter = undefined
        this.nextRetry = Date.now() + 5000
        this.report('unavailable')
        throw Error('Connection unavailable')
      })
    }
    return this.adapter
  }

  async checked() {
    const now = Date.now()
    if (this.probe && now < this.probe.until) return this.probe.value
    const value = this.checkHeight().catch(() => {
      this.report('unavailable')
      throw Error('Network unavailable')
    })
    this.probe = { until: now + this.limits.checkIntervalSeconds * 1000, value }
    return value
  }

  private async checkHeight() {
    const adapter = await this.connect()
    if (adapter.probe && !this.mock) {
      const height = await adapter.probe()
      const now = Date.now()
      if (!this.tip || height > this.tip.height) this.tip = { height, changed: now }
      if (height < this.tip.height || now - this.tip.changed >= this.limits.staleBlockSeconds * 1000)
        throw Error('Network is not advancing')
    }
    return adapter
  }

  invalidate() {
    this.balance = undefined
  }

  async account(features: Site['features'], ledger: Ledger): Promise<AccountInfo> {
    const adapter = await this.checked()
    const { amount, reserve, warning, dailyBudget, dailyFeeBudget } = payout(this.chain)
    const now = Date.now()
    if (!this.balance || this.balance.until <= now) {
      const read = async () => {
        const funds = adapter.funds
          ? await adapter.funds(amount)
          : { balance: await adapter.balance(), low: false }
        const updatedAt = Date.now()
        const { id } = this.chain
        const fee =
          this.chain.type === 'cosmos' ? BigInt(this.chain.fee.amount) : (funds.estimatedFee ?? 0n)
        const retryAt = Math.max(
          ledger.budgetRetryAt(id, amount, dailyBudget, updatedAt),
          fee > 0n ? ledger.budgetRetryAt(id, fee, dailyFeeBudget, updatedAt, 'fees') : 0
        )
        // Cache the advisory budget with the balance. A signature still needs
        // a fresh, transactional budget check at the exact fee before broadcast.
        const exceedsCap = fee > dailyFeeBudget
        return {
          balance: funds.balance,
          low: funds.low || funds.balance < amount + reserve,
          updatedAt,
          exhausted: exceedsCap || !!retryAt,
          retryAt: exceedsCap ? 0 : retryAt
        }
      }
      this.balance = { until: now + 10000, value: read() }
    }
    const cached = this.balance
    const reading = await cached.value
    // A countdown can end before the ordinary balance cache expires.
    if (reading.retryAt) cached.until = Math.min(cached.until, reading.retryAt)
    const info: AccountInfo = {
      status: reading.exhausted ? 'budget' : reading.low ? 'low' : 'available',
      low: reading.low,
      updatedAt: reading.updatedAt
    }
    if (reading.retryAt) info.retryAt = reading.retryAt
    if (features.showFaucetAddress) info.address = adapter.address
    if (features.showBalance) info.balance = display(reading.balance, this.chain.token.decimals)
    if (warning > 0n && reading.balance <= warning) info.warning = true
    return info
  }
}
