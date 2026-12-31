import { createHash } from 'node:crypto'
import { DirectSecp256k1HdWallet } from '@cosmjs/proto-signing'
import { BaseAccount } from 'cosmjs-types/cosmos/auth/v1beta1/auth'
import { QueryAccountResponse } from 'cosmjs-types/cosmos/auth/v1beta1/query'
import { QueryBalanceResponse } from 'cosmjs-types/cosmos/bank/v1beta1/query'
import { MsgSend } from 'cosmjs-types/cosmos/bank/v1beta1/tx'
import { TxBody, TxRaw } from 'cosmjs-types/cosmos/tx/v1beta1/tx'
import { keccak256, parseTransaction, type Hex } from 'viem'
import { generatePrivateKey } from 'viem/accounts'
import { afterEach, expect, it, vi } from 'vitest'
import { createAdapter } from '../src/server/adapters'
import { randomRecipient } from './recipient'

// Exercise the installed SDKs, including their serializers, with throwaway in-memory
// accounts. Only the HTTP boundary is replaced. No request can reach a network.
const common = {
  id: 'offline',
  name: 'Offline',
  rpc: 'https://offline.invalid',
  token: { symbol: 'TEST', denom: 'utest', decimals: 6 },
  claim: { amount: '1', cooldownHours: 24, maxPerAddress: 1, maxPerIp: 10, dailyBudget: '100' }
}

function rpc(handle: (method: string, params: Record<string, string>) => unknown) {
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const { method, id, params } = JSON.parse(String(init.body))
    const result = handle(method, params)
    return Response.json({
      jsonrpc: '2.0',
      id,
      ...(result === undefined ? { error: { code: -32601, message: 'Unsupported method' } } : { result })
    })
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it('round-trips a locally signed CosmJS bank send through CometBFT query and receipt formats', async () => {
  const chain = {
    ...common,
    type: 'cosmos',
    chainId: 'offline-1',
    addressPrefix: 'demo',
    fee: { amount: '1000', denom: 'utest', gas: '120000' },
    wallet: { mnemonicEnv: 'OFFLINE_TEST_MNEMONIC', hdPath: "m/44'/118'/0'/0/0" }
  } as const
  const wallet = await DirectSecp256k1HdWallet.generate(12, { prefix: chain.addressPrefix })
  vi.stubEnv(chain.wallet.mnemonicEnv, wallet.mnemonic)
  const [{ address }] = await wallet.getAccounts()
  const value = BaseAccount.encode({
    address,
    accountNumber: 3n,
    sequence: 4n,
    pubKey: undefined
  }).finish()
  const account = { typeUrl: '/cosmos.auth.v1beta1.BaseAccount', value }
  const balance = { amount: '2000000', denom: 'utest' }
  let tx = ''
  let hash = ''
  let chainId: string = chain.chainId
  let indexed = true
  rpc((method, params) => {
    switch (method) {
      case 'status':
        return {
          node_info: {
            id: '01',
            listen_addr: 'offline',
            network: chainId,
            version: '0.38.0',
            channels: '',
            moniker: 'demo',
            other: {},
            protocol_version: { app: '1', block: '1', p2p: '1' }
          },
          sync_info: {
            latest_block_hash: '01',
            latest_app_hash: '01',
            latest_block_height: '1',
            latest_block_time: '2025-01-01T00:00:00Z',
            catching_up: false
          },
          validator_info: {
            pub_key: { type: 'tendermint/PubKeyEd25519', value: 'AQ==' },
            voting_power: '0',
            address: '01'
          }
        }
      case 'abci_query': {
        const response = params.path.endsWith('/Balance')
          ? QueryBalanceResponse.encode({ balance }).finish()
          : QueryAccountResponse.encode({ account }).finish()
        return { response: { height: '1', value: Buffer.from(response).toString('base64') } }
      }
      case 'broadcast_tx_sync':
        tx = params.tx
        hash = createHash('sha256').update(Buffer.from(tx, 'base64')).digest('hex').toUpperCase()
        return { hash, code: 0 }
      case 'tx_search':
        if (!indexed) return undefined
        if (!tx) return { total_count: '0', txs: [] }
        return { total_count: '1', txs: [{ tx, hash, tx_result: { code: 0 }, height: '2', index: 0 }] }
    }
  })
  const adapter = await createAdapter(chain, false)
  expect(adapter.address).toBe(address)
  expect(await adapter.probe!()).toBe(1n)
  chainId = 'other-network'
  await expect(adapter.probe!()).rejects.toThrow(/^Chain operation failed$/)
  chainId = chain.chainId
  indexed = false
  await expect(adapter.probe!()).rejects.toThrow(/^Chain operation failed$/)
  indexed = true
  expect(await adapter.balance()).toBe(2000000n)
  expect(await adapter.funds!(1999000n)).toEqual({ balance: 2000000n, low: false })
  expect(await adapter.funds!(1999001n)).toEqual({ balance: 2000000n, low: true })
  expect(tx).toBe('')
  const target = adapter.normalize(randomRecipient(chain))
  const record = vi.fn()
  expect(await adapter.send(target, 1000000n, record)).toBe('confirmed')
  expect(record).toHaveBeenCalledWith(hash, 1000n)
  expect(await adapter.status(hash)).toBe('confirmed')
  const raw = TxRaw.decode(Buffer.from(tx, 'base64'))
  expect(raw.signatures[0]).toHaveLength(64)
  const [message] = TxBody.decode(raw.bodyBytes).messages
  expect(message.typeUrl).toBe('/cosmos.bank.v1beta1.MsgSend')
  expect(MsgSend.decode(message.value)).toEqual({
    fromAddress: address,
    toAddress: target,
    amount: [{ denom: 'utest', amount: '1000000' }]
  })
})

it.each(['legacy', 'eip1559'])(
  'round-trips a locally signed viem %s native transfer and receipt',
  async (type) => {
    const chain = {
      ...common,
      type: 'evm',
      chainId: '123456',
      maxGas: 100000,
      maxFeePerGas: '100000000000',
      wallet: { privateKeyEnv: 'OFFLINE_TEST_PRIVATE_KEY' }
    } as const
    vi.stubEnv(chain.wallet.privateKeyEnv, generatePrivateKey())
    let raw: Hex = '0x'
    let hash: Hex = '0x'
    rpc((method, params) => {
      switch (method) {
        case 'eth_chainId':
          return '0x1e240'
        case 'eth_blockNumber':
          return '0x5'
        case 'eth_getBalance':
          return '0xde0b6b3a7640000'
        case 'eth_getTransactionCount':
          return '0x4'
        case 'eth_getBlockByNumber':
          return type === 'legacy' ? {} : { baseFeePerGas: '0x9' }
        case 'eth_maxPriorityFeePerGas':
          return '0x2'
        case 'eth_gasPrice':
          return '0x10'
        case 'eth_estimateGas':
          return '0x5208'
        case 'eth_sendRawTransaction':
          raw = params[0] as Hex
          hash = keccak256(raw)
          return hash
        case 'eth_getTransactionReceipt':
          if (raw === '0x') return null
          return { transactionHash: hash, status: '0x1', blockNumber: '0x5', logs: [] }
      }
    })
    const adapter = await createAdapter(chain, false)
    expect(await adapter.probe!()).toBe(5n)
    const fee = 21000n * (type === 'legacy' ? 19n : 12n)
    const available = 10n ** 18n
    expect(await adapter.funds!(available - fee)).toEqual({
      balance: available,
      low: false,
      estimatedFee: fee
    })
    expect(await adapter.funds!(available - fee + 1n)).toEqual({
      balance: available,
      low: true,
      estimatedFee: fee
    })
    expect(raw).toBe('0x')
    const target = randomRecipient(chain)
    const record = vi.fn()
    expect(await adapter.send(target, 1000000n, record)).toBe('confirmed')
    expect(record).toHaveBeenCalledWith(hash, fee)
    expect(await adapter.status(hash)).toBe('confirmed')
    const decoded = parseTransaction(raw)
    expect(decoded.to?.toLowerCase()).toBe(target.toLowerCase())
    expect(decoded).toMatchObject({ type, chainId: 123456, nonce: 4, value: 1000000n, gas: 21000n })
  }
)
