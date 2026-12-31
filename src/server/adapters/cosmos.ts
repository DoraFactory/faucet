import { createHash } from 'node:crypto'
import { stringToPath } from '@cosmjs/crypto'
import { DirectSecp256k1HdWallet } from '@cosmjs/proto-signing'
import { BroadcastTxError, SigningStargateClient } from '@cosmjs/stargate'
import { TxRaw } from 'cosmjs-types/cosmos/tx/v1beta1/tx'
import type { Chain } from '../../config/schema'
import { InsufficientFundsError, minimumReserve, type Driver, type TransferStatus } from './driver'

// getChainId() is cached by StargateClient. Query the status endpoint on each
// probe to detect RPC failover to a different chain without fetching a whole block.
async function latestHeight(rpc: string, chainId: string) {
  const response = await fetch(rpc, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'status', params: {} }),
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(8000)
  })
  if (!response.ok) throw new Error('RPC unavailable')
  const { result } = await response.json()
  if (
    result?.node_info?.network !== chainId ||
    result.node_info.other?.tx_index === 'off' ||
    result.sync_info?.catching_up !== false
  )
    throw new Error('Network unavailable')
  const height = BigInt(result.sync_info.latest_block_height)
  if (height < 1n) throw new Error('Invalid height')
  return height
}

function outcome(code: number): TransferStatus {
  if (!Number.isSafeInteger(code) || code < 0) return 'pending'
  return code === 0 ? 'confirmed' : 'failed'
}

export async function cosmosDriver(
  chain: Extract<Chain, { type: 'cosmos' }>,
  rpc: string
): Promise<Driver> {
  const mnemonic = process.env[chain.wallet.mnemonicEnv]?.trim().replace(/\s+/g, ' ')
  if (!mnemonic) throw new Error('Missing signing credentials')
  const wallet = await DirectSecp256k1HdWallet.fromMnemonic(mnemonic, {
    hdPaths: [stringToPath(chain.wallet.hdPath)],
    prefix: chain.addressPrefix
  })
  const [{ address }] = await wallet.getAccounts()
  const client = await SigningStargateClient.connectWithSigner(rpc, wallet)
  if ((await client.getChainId()) !== chain.chainId) {
    client.disconnect()
    throw new Error('Wrong network')
  }
  const { gas, amount, denom } = chain.fee
  const fee = { gas, amount: [{ amount, denom }] }
  const feeAmount = BigInt(amount)
  const sameToken = denom === chain.token.denom
  const reserve = minimumReserve(chain) + (sameToken ? feeAmount : 0n)
  async function balance(token = chain.token.denom) {
    const coin = await client.getBalance(address, token)
    return BigInt(coin.amount)
  }
  async function funds(value: bigint) {
    const [available, gasBalance] = await Promise.all([
      balance(),
      sameToken || feeAmount === 0n ? undefined : balance(denom)
    ])
    const low = available < value + reserve || (gasBalance !== undefined && gasBalance < feeAmount)
    return { balance: available, low }
  }
  return {
    address,
    balance: () => balance(),
    funds,
    async probe() {
      // A missing transaction is fine. Disabled tx_search must fail readiness.
      const [height] = await Promise.all([
        latestHeight(rpc, chain.chainId),
        client.getTx('0'.repeat(64))
      ])
      return height
    },
    async sign(recipient, value) {
      if ((await funds(value)).low) throw new InsufficientFundsError()
      const msg = {
        typeUrl: '/cosmos.bank.v1beta1.MsgSend',
        value: {
          fromAddress: address,
          toAddress: recipient,
          amount: [{ amount: value.toString(), denom: chain.token.denom }]
        }
      }
      const sequence = await client.getSequence(address)
      const signed = await client.sign(address, [msg], fee, '', { ...sequence, chainId: chain.chainId })
      const bytes = TxRaw.encode(signed).finish()
      const hash = createHash('sha256').update(bytes).digest('hex').toUpperCase()
      return {
        hash,
        fee: feeAmount,
        async broadcast() {
          try {
            const result = await client.broadcastTx(bytes, 15_000, 1_500)
            if (result.transactionHash.toUpperCase() !== hash) return 'pending'
            return outcome(result.code)
          } catch (error) {
            // CheckTx rejection is definitive. A transport error is not.
            return error instanceof BroadcastTxError ? 'failed' : 'pending'
          }
        }
      }
    },
    async status(hash) {
      const result = await client.getTx(hash)
      if (!result || result.hash.toUpperCase() !== hash.toUpperCase()) return 'pending'
      return outcome(result.code)
    }
  }
}
