import {
  createWalletClient,
  defineChain,
  Eip1559FeesNotSupportedError,
  getAddress,
  http,
  InvalidInputRpcError,
  InvalidParamsRpcError,
  keccak256,
  MethodNotFoundRpcError,
  MethodNotSupportedRpcError,
  publicActions,
  TransactionReceiptNotFoundError,
  TransactionRejectedRpcError,
  zeroHash,
  type Hex,
  type TransactionReceipt
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import type { Chain } from '../../config/schema'
import {
  FeeLimitError,
  InsufficientFundsError,
  minimumReserve,
  type Driver,
  type TransferStatus
} from './driver'

// Only classify a rejection at the send boundary. In particular, duplicate,
// nonce and transport errors may mean the transaction has already been seen.
function refused(error: unknown) {
  if (
    error instanceof InvalidParamsRpcError ||
    error instanceof MethodNotFoundRpcError ||
    error instanceof MethodNotSupportedRpcError
  )
    return true
  if (!(error instanceof InvalidInputRpcError || error instanceof TransactionRejectedRpcError))
    return false
  return /^(?:intrinsic gas too low|invalid sender|transaction type not supported|insufficient funds for gas \* price \+ value|max fee per gas less than block base fee)(?:$|:)/i.test(
    error.details
  )
}

export async function evmDriver(
  chain: Exclude<Chain, { type: 'cosmos' }>,
  rpc: string
): Promise<Driver> {
  const key = process.env[chain.wallet.privateKeyEnv]?.trim()
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error('Invalid signing credentials')
  const account = privateKeyToAccount(key as Hex)
  const { symbol, decimals } = chain.token
  const network = defineChain({
    id: Number(chain.chainId),
    name: chain.name,
    nativeCurrency: { name: symbol, symbol, decimals },
    rpcUrls: { default: { http: [rpc] } }
  })
  const client = createWalletClient({
    chain: network,
    account,
    cacheTime: 0,
    transport: http(rpc, { timeout: 8_000, retryCount: 0 })
  }).extend(publicActions)
  if ((await client.getChainId()) !== network.id) throw new Error('Wrong network')

  const balance = () => client.getBalance({ address: account.address })
  const reserve = minimumReserve(chain)
  const confirmations = chain.confirmations ?? 1
  const priceLimit = BigInt(chain.maxFeePerGas)
  async function estimatePrice() {
    try {
      return (await client.estimateFeesPerGas()).maxFeePerGas
    } catch (error) {
      if (!(error instanceof Eip1559FeesNotSupportedError)) throw error
      return (await client.estimateFeesPerGas({ type: 'legacy' })).gasPrice
    }
  }
  async function lookup(hash: Hex) {
    try {
      return await client.getTransactionReceipt({ hash })
    } catch (error) {
      if (error instanceof TransactionReceiptNotFoundError) return null
      throw error
    }
  }
  async function outcome(hash: Hex, initial?: TransactionReceipt): Promise<TransferStatus> {
    // Read the current tip before re-reading the receipt. A cached first
    // inclusion may have disappeared or moved to a new block during a reorg.
    const tip = confirmations > 1 ? await client.getBlockNumber({ cacheTime: 0 }) : undefined
    const receipt = initial && confirmations === 1 ? initial : await lookup(hash)
    if (!receipt || receipt.transactionHash.toLowerCase() !== hash.toLowerCase()) return 'pending'
    if (
      tip !== undefined &&
      (receipt.blockNumber == null || tip < receipt.blockNumber + BigInt(confirmations - 1))
    )
      return 'pending'
    if (receipt.status === 'success') return 'confirmed'
    return receipt.status === 'reverted' ? 'failed' : 'pending'
  }
  return {
    address: account.address,
    balance,
    async probe() {
      const [id, height] = await Promise.all([
        client.getChainId(),
        client.getBlockNumber({ cacheTime: 0 }),
        lookup(zeroHash)
      ])
      if (id !== network.id || height < 1n) throw new Error('Network unavailable')
      return height
    },
    async funds(value) {
      // Before the recipient is known, quote a simple native transfer.
      // Signing always rechecks the exact gas and price of the actual request.
      const [available, price] = await Promise.all([balance(), estimatePrice()])
      if (price > priceLimit) throw new FeeLimitError()
      const estimatedFee = 21_000n * price
      return { balance: available, low: available < reserve + value + estimatedFee, estimatedFee }
    },
    async sign(recipient, value) {
      // Gas estimation itself can fail when the account cannot cover the transfer.
      const available = await balance()
      if (value + reserve > available) throw new InsufficientFundsError()
      const request = await client.prepareTransactionRequest({ to: getAddress(recipient), value })
      const price = request.maxFeePerGas ?? request.gasPrice
      if (request.gas > BigInt(chain.maxGas) || price > priceLimit) throw new FeeLimitError()
      const fee = request.gas * price
      if (value + reserve + fee > available) throw new InsufficientFundsError()
      const serializedTransaction = await client.signTransaction(request)
      const hash = keccak256(serializedTransaction)
      return {
        hash,
        fee,
        async broadcast() {
          let submitted: Hex
          try {
            submitted = await client.sendRawTransaction({ serializedTransaction })
          } catch (error) {
            return refused(error) ? 'failed' : 'pending'
          }
          if (submitted.toLowerCase() !== hash) return 'pending'
          const receipt = await client.waitForTransactionReceipt({
            hash,
            confirmations,
            timeout: 15_000,
            pollingInterval: 1_500,
            checkReplacement: false
          })
          return outcome(hash, receipt)
        }
      }
    },
    async status(hash) {
      return outcome(hash as Hex)
    }
  }
}
