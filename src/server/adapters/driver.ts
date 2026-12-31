import { atomic } from '../../config/amount'
import type { Chain } from '../../config/schema'

export type TransferStatus = 'confirmed' | 'failed' | 'pending'
type Funds = { balance: bigint; low: boolean; estimatedFee?: bigint }

export function minimumReserve(chain: Chain): bigint {
  const value = chain.claim.minimumReserve
  return !value || /^0(?:\.0+)?$/.test(value) ? 0n : atomic(value, chain.token.decimals)
}

export interface Adapter {
  address: string
  normalize(input: string): string
  balance(): Promise<bigint>
  probe?(): Promise<bigint>
  funds?(amount: bigint): Promise<Funds>
  send(
    recipient: string,
    amount: bigint,
    onSigned: (hash: string, fee?: bigint) => void
  ): Promise<TransferStatus>
  status(hash: string): Promise<TransferStatus>
}

// A timed-out signing operation must never continue on to broadcast in the background.
export interface Driver extends Pick<Adapter, 'address' | 'balance' | 'status'> {
  probe(): Promise<bigint>
  funds(amount: bigint): Promise<Funds>
  sign(
    recipient: string,
    amount: bigint
  ): Promise<{
    hash: string
    fee: bigint
    broadcast(): Promise<TransferStatus>
  }>
}

export class FeeLimitError extends Error {
  constructor() {
    super('Network fee exceeds the configured limit')
  }
}

export class InsufficientFundsError extends Error {
  constructor() {
    super('Insufficient faucet funds')
  }
}
