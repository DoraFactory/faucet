import type { Chain } from '../config/schema'
import { atomic } from '../config/amount'

export function payout(chain: Chain) {
  const { claim, token } = chain
  const units = (n?: string) => (!n || n === '0' ? 0n : atomic(n, token.decimals))
  const amount = units(claim.amount)
  const dailyBudget = units(claim.dailyBudget)
  const feeCeiling =
    chain.type === 'cosmos'
      ? BigInt(chain.fee.amount)
      : BigInt(chain.maxGas) * BigInt(chain.maxFeePerGas)
  // An older configuration gets a finite cap in fee-denom atomic units.
  const dailyFeeBudget = claim.dailyFeeBudget
    ? BigInt(claim.dailyFeeBudget)
    : feeCeiling * (dailyBudget / amount)
  return {
    ...claim,
    amount,
    dailyBudget,
    dailyFeeBudget,
    reserve: units(claim.minimumReserve),
    warning: units(claim.lowBalanceThreshold)
  }
}
