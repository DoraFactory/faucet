import { randomBytes } from 'node:crypto'
import type { Chain } from '../../config/schema'
import { mockSender, normalizeAddress } from './address'
import { cosmosDriver } from './cosmos'
import { evmDriver } from './evm'
import {
  FeeLimitError,
  InsufficientFundsError,
  minimumReserve,
  type Adapter,
  type Driver
} from './driver'

export { FeeLimitError, InsufficientFundsError, type Adapter, type TransferStatus } from './driver'

function mockDriver(chain: Chain): Driver {
  const balance = 12840n * 10n ** BigInt(chain.token.decimals)
  const fee = chain.type === 'cosmos' ? BigInt(chain.fee.amount) : 0n
  const reserve =
    minimumReserve(chain) + (chain.type === 'cosmos' && chain.fee.denom === chain.token.denom ? fee : 0n)
  const low = (amount: bigint) => balance < amount + reserve
  return {
    address: mockSender(chain),
    async balance() {
      return balance
    },
    async probe() {
      return BigInt(Math.floor(Date.now() / 1000))
    },
    async funds(amount) {
      return { balance, low: low(amount) }
    },
    async status() {
      return 'confirmed'
    },
    async sign(_recipient, amount) {
      if (low(amount)) throw new InsufficientFundsError()
      const id = randomBytes(32).toString('hex')
      return {
        hash: chain.type === 'cosmos' ? id.toUpperCase() : `0x${id}`,
        fee,
        async broadcast() {
          return 'confirmed'
        }
      }
    }
  }
}

// RPC/SDK exceptions can contain a secret endpoint, request body, or wallet input.
async function bounded<T>(run: () => Promise<T>, ms = 15_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(reject, ms)
    })
    return await Promise.race([run(), timeout])
  } catch (error) {
    if (error instanceof InsufficientFundsError || error instanceof FeeLimitError) throw error
    throw new Error('Chain operation failed')
  } finally {
    clearTimeout(timer)
  }
}

async function liveDriver(chain: Chain) {
  const rpc = chain.rpcEnv ? process.env[chain.rpcEnv]?.trim() : chain.rpc
  if (!rpc) throw new Error('Missing RPC endpoint')
  return chain.type === 'cosmos' ? cosmosDriver(chain, rpc) : evmDriver(chain, rpc)
}

export async function createAdapter(chain: Chain, mock: boolean): Promise<Adapter> {
  const driver = mock ? mockDriver(chain) : await bounded(() => liveDriver(chain))
  return {
    address: driver.address,
    normalize: (input) => normalizeAddress(chain, input),
    balance: () => bounded(() => driver.balance()),
    probe: () => bounded(() => driver.probe(), 10_000),
    funds: (amount) => bounded(() => driver.funds(amount)),
    async send(recipient, amount, onSigned) {
      const target = normalizeAddress(chain, recipient)
      if (target === driver.address || amount <= 0n) throw new Error('Invalid transfer')
      const signed = await bounded(() => driver.sign(target, amount))
      // The durable claim record is the only way to reconcile after a crash.
      // A failed write aborts the transfer before sending anything to the node.
      await onSigned(signed.hash, signed.fee)
      return bounded(signed.broadcast, 22_000).catch(() => 'pending' as const)
    },
    async status(hash) {
      const pattern = chain.type === 'cosmos' ? /^[0-9a-f]{64}$/i : /^0x[0-9a-f]{64}$/i
      if (!pattern.test(hash)) throw new Error('Invalid transaction hash')
      // Missing receipts remain pending. Propagate sanitized query failures
      // so the caller can report a degraded RPC while keeping the ledger locked.
      return bounded(() => driver.status(hash))
    }
  }
}
