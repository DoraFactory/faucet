import { toBech32 } from '@cosmjs/encoding'
import { DirectSecp256k1HdWallet } from '@cosmjs/proto-signing'
import { BroadcastTxError, SigningStargateClient } from '@cosmjs/stargate'
import {
  bytesToHex,
  getAddress,
  keccak256,
  TransactionReceiptNotFoundError,
  TransactionRejectedRpcError,
  zeroAddress,
  zeroHash
} from 'viem'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Chain } from '../src/config/schema'
import { createAdapter, FeeLimitError, InsufficientFundsError } from '../src/server/adapters'
import { randomRecipient } from './recipient'

const common = {
  id: 'demo',
  name: 'Demo',
  rpc: 'https://rpc.example.invalid',
  token: { symbol: 'TEST', denom: 'utest', decimals: 18 },
  claim: { amount: '1', maxPerIp: 10, maxPerAddress: 1, cooldownHours: 24, dailyBudget: '500' }
}
const cosmos = {
  ...common,
  type: 'cosmos',
  chainId: 'demo-1',
  addressPrefix: 'demo',
  wallet: { mnemonicEnv: 'DEMO_MNEMONIC', hdPath: "m/44'/118'/0'/0/0" },
  fee: { amount: '1000', gas: '120000', denom: 'utest' }
} as const satisfies Chain
const evm = {
  ...common,
  type: 'evm',
  chainId: '123',
  wallet: { privateKeyEnv: 'DEMO_PRIVATE_KEY' },
  maxGas: 100000,
  maxFeePerGas: '100000000000'
} as const satisfies Chain
const ethermint = { ...evm, type: 'ethermint', addressPrefix: 'demo' } as const satisfies Chain
const bytes = new Uint8Array(20).fill(123)
const bech = toBech32('demo', bytes)
const hex = bytesToHex(bytes)

const rpc = vi.hoisted(() => ({
  getChainId: vi.fn(),
  getBlockNumber: vi.fn(),
  estimateFeesPerGas: vi.fn(),
  getBalance: vi.fn(),
  prepareTransactionRequest: vi.fn(),
  signTransaction: vi.fn(),
  sendRawTransaction: vi.fn(),
  waitForTransactionReceipt: vi.fn(),
  getTransactionReceipt: vi.fn()
}))
vi.mock('viem', async (importOriginal) => ({
  ...(await importOriginal<typeof import('viem')>()),
  createWalletClient: () => ({ extend: () => rpc })
}))
vi.mock('viem/accounts', () => ({
  privateKeyToAccount: () => ({ address: getAddress(hex) })
}))

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.resetAllMocks()
  vi.unstubAllEnvs()
})

describe('canonical faucet addresses', () => {
  it('checks Cosmos prefix, payload length and checksum', async () => {
    const adapter = await createAdapter(cosmos, true)
    expect(adapter.normalize(bech)).toBe(bech)
    for (const invalid of [
      hex,
      toBech32('other', bytes),
      bech.slice(0, -1),
      toBech32('demo', bytes.slice(1)),
      toBech32('demo', new Uint8Array(20)),
      'demo123456'
    ]) {
      expect(() => adapter.normalize(invalid)).toThrow('Invalid address')
    }
  })

  it('requires valid 0x addresses and checks mixed-case checksums', async () => {
    const adapter = await createAdapter(evm, true)
    expect(adapter.normalize(hex)).toBe(getAddress(hex))
    expect(adapter.normalize(getAddress(hex))).toBe(getAddress(hex))
    const badCase = getAddress(hex).replace(/[A-F]/, (letter) => letter.toLowerCase())
    for (const invalid of [bech, zeroAddress, hex.slice(1), badCase, '0x123']) {
      expect(() => adapter.normalize(invalid)).toThrow('Invalid address')
    }
  })

  it('maps Ethermint aliases to one recipient for quota checks', async () => {
    const adapter = await createAdapter(ethermint, true)
    expect(adapter.normalize(bech)).toBe(adapter.normalize(hex))
    expect(() => adapter.normalize(toBech32('other', bytes))).toThrow()
  })
})

describe.each([cosmos, evm, ethermint])('$type offline demo', (chain) => {
  it('simulates independent transfers in atomic units with no RPC or signing key', async () => {
    const adapter = await createAdapter(chain, true)
    const recipient = randomRecipient(chain)
    expect(await adapter.balance()).toBe(12840n * 10n ** 18n)
    const hashes = new Set<string>()
    for (let i = 0; i < 2; i++) {
      const result = await adapter.send(recipient, 1n, (hash) => hashes.add(hash))
      expect(result).toBe('confirmed')
    }
    expect(hashes.size).toBe(2)
    for (const hash of hashes) expect(await adapter.status(hash)).toBe('confirmed')
    await expect(adapter.status('invalid')).rejects.toThrow()
  })

  it('never signs for a zero amount or sends back to itself', async () => {
    const adapter = await createAdapter(chain, true)
    const save = vi.fn()
    await expect(adapter.send(randomRecipient(chain), 0n, save)).rejects.toThrow()
    await expect(adapter.send(adapter.address, 1n, save)).rejects.toThrow()
    expect(save).not.toHaveBeenCalled()
  })
})

describe('RPC and signing boundaries with offline doubles', () => {
  function evmClient(chain: Chain = evm) {
    vi.stubEnv(evm.wallet.privateKeyEnv, '0x' + 'ac'.repeat(32))
    rpc.getChainId.mockResolvedValue(Number(evm.chainId))
    rpc.getBlockNumber.mockResolvedValue(25n)
    rpc.estimateFeesPerGas.mockResolvedValue({ maxFeePerGas: 5n })
    rpc.getBalance.mockResolvedValue(10n ** 18n)
    rpc.prepareTransactionRequest.mockResolvedValue({ gas: 21000n, maxFeePerGas: 5n })
    rpc.signTransaction.mockResolvedValue('0x1234')
    return createAdapter(chain, false)
  }

  function cosmosClient() {
    vi.stubEnv(cosmos.wallet.mnemonicEnv, 'mock signer')
    const wallet = { getAccounts: async () => [{ address: bech }] }
    const client = {
      getChainId: vi.fn().mockResolvedValue(cosmos.chainId),
      getBalance: vi.fn().mockResolvedValue({ amount: '1000000000' }),
      getSequence: vi.fn().mockResolvedValue({ accountNumber: 1, sequence: 2 }),
      getTx: vi.fn(),
      sign: vi.fn().mockResolvedValue({ bodyBytes: bytes, authInfoBytes: bytes, signatures: [] }),
      broadcastTx: vi.fn(),
      disconnect: vi.fn()
    }
    vi.spyOn(DirectSecp256k1HdWallet, 'fromMnemonic').mockResolvedValue(
      wallet as unknown as DirectSecp256k1HdWallet
    )
    vi.spyOn(SigningStargateClient, 'connectWithSigner').mockResolvedValue(
      client as unknown as SigningStargateClient
    )
    return client
  }

  it('guards against network mismatch and suppresses raw SDK errors', async () => {
    const client = cosmosClient()
    client.getChainId.mockResolvedValueOnce('different')
    await expect(createAdapter(cosmos, false)).rejects.toThrow('Chain operation failed')
    expect(client.sign).not.toHaveBeenCalled()
    rpc.getChainId.mockResolvedValueOnce(42)
    await expect(evmClient()).rejects.toThrow('Chain operation failed')
    rpc.getChainId.mockRejectedValueOnce(new Error('sensitive endpoint'))
    await expect(evmClient()).rejects.toThrow(/^Chain operation failed$/)
    expect(rpc.signTransaction).not.toHaveBeenCalled()
  })

  it('does not broadcast if recording the signed hash failed', async () => {
    const client = cosmosClient()
    const c = await createAdapter(cosmos, false)
    const e = await evmClient()
    const fail = () => {
      throw new Error('Disk full')
    }
    await expect(c.send(randomRecipient(cosmos), 5n, fail)).rejects.toThrow('Disk full')
    await expect(e.send(randomRecipient(evm), 5n, fail)).rejects.toThrow('Disk full')
    expect(client.broadcastTx).not.toHaveBeenCalled()
    expect(rpc.sendRawTransaction).not.toHaveBeenCalled()
  })

  it('never broadcasts a signature that arrived after the signing deadline', async () => {
    vi.useFakeTimers()
    const adapter = await evmClient()
    const save = vi.fn()
    rpc.signTransaction.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          setTimeout(() => resolve('0x1234'), 30_000)
        })
    )
    const result = expect(adapter.send(randomRecipient(evm), 1n, save)).rejects.toThrow(
      'Chain operation failed'
    )
    await vi.advanceTimersByTimeAsync(35_000)
    await result
    expect(rpc.signTransaction).toHaveBeenCalledTimes(1)
    expect(save).not.toHaveBeenCalled()
    expect(rpc.sendRawTransaction).not.toHaveBeenCalled()
  })

  it('reserves the transfer fee when checking spendable funds', async () => {
    const client = cosmosClient()
    const c = await createAdapter(cosmos, false)
    const e = await evmClient()
    client.getBalance.mockResolvedValue({ amount: '1000' })
    rpc.getBalance.mockResolvedValue(1000n)
    await expect(c.send(randomRecipient(cosmos), 1n, vi.fn())).rejects.toBeInstanceOf(
      InsufficientFundsError
    )
    await expect(e.send(randomRecipient(evm), 1n, vi.fn())).rejects.toBeInstanceOf(
      InsufficientFundsError
    )
    expect(client.sign).not.toHaveBeenCalled()
    expect(rpc.signTransaction).not.toHaveBeenCalled()
  })

  it('holds the configured token reserve and checks Cosmos fee balances independently', async () => {
    const client = cosmosClient()
    const chain = {
      ...cosmos,
      fee: { ...cosmos.fee, denom: 'ugas' },
      claim: { ...cosmos.claim, minimumReserve: '0.000000000000000002' }
    }
    const c = await createAdapter(chain, false)
    let gas = 1000n
    client.getBalance.mockImplementation(async (_: string, denom: string) => ({
      amount: denom === 'ugas' ? gas.toString() : '7'
    }))
    expect(await c.funds!(5n)).toEqual({ balance: 7n, low: false })
    expect(await c.funds!(6n)).toEqual({ balance: 7n, low: true })
    await expect(c.send(randomRecipient(chain), 6n, vi.fn())).rejects.toBeInstanceOf(
      InsufficientFundsError
    )
    gas--
    expect(await c.funds!(5n)).toEqual({ balance: 7n, low: true })
    await expect(c.send(randomRecipient(chain), 5n, vi.fn())).rejects.toBeInstanceOf(
      InsufficientFundsError
    )
    expect(client.sign).not.toHaveBeenCalled()
  })

  it('checks the actual EVM gas upper bound before signing even when the basic transfer estimate fits', async () => {
    const e = await evmClient({ ...evm, claim: { ...evm.claim, minimumReserve: '1' } })
    const available = 10n ** 18n + 105001n
    rpc.getBalance.mockResolvedValue(available)
    expect(await e.funds!(1n)).toEqual({ balance: available, low: false, estimatedFee: 105000n })
    expect(await e.funds!(2n)).toEqual({ balance: available, low: true, estimatedFee: 105000n })
    rpc.prepareTransactionRequest.mockResolvedValue({ gas: 25000n, maxFeePerGas: 5n })
    await expect(e.send(randomRecipient(evm), 1n, vi.fn())).rejects.toBeInstanceOf(
      InsufficientFundsError
    )
    expect(rpc.signTransaction).not.toHaveBeenCalled()
    rpc.estimateFeesPerGas.mockResolvedValue({ maxFeePerGas: BigInt(evm.maxFeePerGas) + 1n })
    await expect(e.funds!(1n)).rejects.toBeInstanceOf(FeeLimitError)
  })

  it('distinguishes missing EVM receipts from RPC failures and detects changed chains', async () => {
    const e = await evmClient()
    rpc.getTransactionReceipt.mockRejectedValue(new TransactionReceiptNotFoundError({ hash: zeroHash }))
    expect(await e.probe!()).toBe(25n)
    expect(await e.status(zeroHash)).toBe('pending')
    rpc.getChainId.mockResolvedValueOnce(321)
    await expect(e.probe!()).rejects.toThrow(/^Chain operation failed$/)
    rpc.getTransactionReceipt.mockRejectedValue(new Error('private diagnostic'))
    await expect(e.probe!()).rejects.toThrow(/^Chain operation failed$/)
    await expect(e.status(zeroHash)).rejects.toThrow(/^Chain operation failed$/)
    expect(rpc.sendRawTransaction).not.toHaveBeenCalled()
  })

  it('only accepts definitive pre-inclusion EVM refusals at the send boundary', async () => {
    const e = await evmClient()
    for (const [reason, status] of [
      ['intrinsic gas too low', 'failed'],
      ['already known', 'pending'],
      ['nonce too low', 'pending'],
      ['unrecognized provider message', 'pending']
    ]) {
      rpc.sendRawTransaction.mockRejectedValueOnce(new TransactionRejectedRpcError(new Error(reason)))
      expect(await e.send(randomRecipient(evm), 1n, vi.fn())).toBe(status)
    }
    expect(rpc.waitForTransactionReceipt).not.toHaveBeenCalled()
    rpc.sendRawTransaction.mockResolvedValue(keccak256('0x1234'))
    rpc.waitForTransactionReceipt.mockRejectedValue(
      new TransactionRejectedRpcError(new Error('intrinsic gas too low'))
    )
    expect(await e.send(randomRecipient(evm), 1n, vi.fn())).toBe('pending')
  })

  it('uses the same EVM confirmation depth after broadcast and on recovery, including a reorg', async () => {
    const e = await evmClient({ ...evm, confirmations: 3 })
    const hash = keccak256('0x1234')
    const first = { transactionHash: hash, status: 'success', blockNumber: 22n }
    rpc.sendRawTransaction.mockResolvedValue(hash)
    rpc.waitForTransactionReceipt.mockResolvedValue(first)
    rpc.getTransactionReceipt.mockResolvedValue({ ...first, blockNumber: 24n })
    expect(await e.send(randomRecipient(evm), 1n, vi.fn())).toBe('pending')
    expect(rpc.waitForTransactionReceipt).toHaveBeenCalledWith(
      expect.objectContaining({ confirmations: 3 })
    )
    expect(await e.status(hash)).toBe('pending')
    rpc.getBlockNumber.mockResolvedValue(26n)
    expect(await e.status(hash)).toBe('confirmed')
    rpc.getTransactionReceipt.mockResolvedValue({ ...first, blockNumber: 25n, status: 'reverted' })
    expect(await e.status(hash)).toBe('pending')
    rpc.getBlockNumber.mockResolvedValue(27n)
    expect(await e.status(hash)).toBe('failed')
  })

  it('persists first and reconciles Cosmos timeouts without rebroadcasting', async () => {
    const client = cosmosClient()
    const adapter = await createAdapter(cosmos, false)
    const save = vi.fn()
    client.broadcastTx.mockRejectedValue(new Error('RPC timeout'))
    expect(await adapter.send(randomRecipient(cosmos), 77n, save)).toBe('pending')
    const hash = save.mock.calls[0][0]
    expect(hash).toMatch(/^[0-9A-F]{64}$/)
    expect(save.mock.invocationCallOrder[0]).toBeLessThan(client.broadcastTx.mock.invocationCallOrder[0])
    expect(client.sign.mock.calls[0][1][0].value.amount).toEqual([{ amount: '77', denom: 'utest' }])
    client.getTx.mockResolvedValueOnce(null).mockResolvedValueOnce({ hash, code: 0 })
    expect(await adapter.status(hash)).toBe('pending')
    expect(await adapter.status(hash)).toBe('confirmed')
    expect(client.broadcastTx).toHaveBeenCalledTimes(1)
  })

  it('recognizes a Cosmos CheckTx refusal but keeps ambiguous results locked', async () => {
    const client = cosmosClient()
    const c = await createAdapter(cosmos, false)
    const save = vi.fn()
    client.broadcastTx.mockRejectedValueOnce(new BroadcastTxError(5, 'sdk', 'private diagnostic'))
    expect(await c.send(randomRecipient(cosmos), 50n, save)).toBe('failed')
    const hash = save.mock.calls[0][0]
    expect(save).toHaveBeenCalledWith(hash, 1000n)
    client.getTx.mockResolvedValueOnce({ hash })
    expect(await c.status(hash)).toBe('pending')
    client.getTx.mockRejectedValueOnce(new Error('private diagnostic'))
    await expect(c.status(hash)).rejects.toThrow(/^Chain operation failed$/)
    expect(client.broadcastTx).toHaveBeenCalledTimes(1)
  })

  it('confirms only a successful receipt for the locally computed hash', async () => {
    const client = cosmosClient()
    const c = await createAdapter(cosmos, false)
    const e = await evmClient()
    const save = vi.fn()
    client.broadcastTx.mockImplementation(async () => ({
      transactionHash: save.mock.calls[0][0],
      code: 0
    }))
    expect(await c.send(randomRecipient(cosmos), 1n, save)).toBe('confirmed')
    const hash = keccak256('0x1234')
    rpc.sendRawTransaction.mockResolvedValue(hash)
    rpc.waitForTransactionReceipt.mockResolvedValue({ transactionHash: hash, status: 'success' })
    expect(await e.send(randomRecipient(evm), 1n, save)).toBe('confirmed')
  })

  it('rejects excessive gas before signing and tracks the exact EVM hash until receipt', async () => {
    const adapter = await evmClient()
    const save = vi.fn()
    rpc.prepareTransactionRequest.mockResolvedValueOnce({ gas: 999999n, gasPrice: 1n })
    await expect(adapter.send(randomRecipient(evm), 1n, save)).rejects.toThrow()
    expect(rpc.signTransaction).not.toHaveBeenCalled()
    const hash = keccak256('0x1234')
    rpc.sendRawTransaction.mockResolvedValue(hash)
    rpc.waitForTransactionReceipt.mockRejectedValueOnce(new Error('RPC timeout'))
    expect(await adapter.send(randomRecipient(evm), 1n, save)).toBe('pending')
    expect(save).toHaveBeenCalledWith(hash, 105000n)
    expect(save.mock.invocationCallOrder[0]).toBeLessThan(
      rpc.sendRawTransaction.mock.invocationCallOrder[0]
    )
    rpc.getTransactionReceipt
      .mockResolvedValueOnce({ transactionHash: keccak256('0xff'), status: 'success' })
      .mockResolvedValueOnce({ transactionHash: hash, status: 'reverted' })
    expect(await adapter.status(hash)).toBe('pending')
    expect(await adapter.status(hash)).toBe('failed')
    expect(rpc.sendRawTransaction).toHaveBeenCalledTimes(1)
  })
})
