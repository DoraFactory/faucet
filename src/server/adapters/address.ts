import { createHash } from 'node:crypto'
import { fromBech32, toBech32 } from '@cosmjs/encoding'
import { bytesToHex, getAddress, isAddress, zeroAddress } from 'viem'
import type { Chain } from '../../config/schema'

function accountBytes(input: string, prefix: string) {
  // A finite limit is required by the underlying decoder. Our longest account is 71 characters.
  const decoded = fromBech32(input, 90)
  if (decoded.prefix !== prefix || decoded.data.length !== 20 || decoded.data.every((b) => b === 0)) {
    throw new Error('Invalid account')
  }
  return decoded.data
}

// Use the same canonical address for signing, self-send protection and quota keys.
export function normalizeAddress(chain: Chain, input: string): string {
  try {
    const address = input.trim()
    if (chain.type === 'cosmos') {
      return toBech32(chain.addressPrefix, accountBytes(address, chain.addressPrefix))
    }
    if (chain.type === 'ethermint' && !address.startsWith('0x')) {
      return getAddress(bytesToHex(accountBytes(address, chain.addressPrefix)))
    }
    if (address !== zeroAddress && isAddress(address, { strict: true })) {
      return getAddress(address)
    }
  } catch {
    // Decoder errors may include the original input.
  }
  throw new Error('Invalid address')
}

export function mockSender(chain: Chain) {
  const bytes = createHash('sha256')
    .update('faucet:' + chain.id)
    .digest()
    .subarray(0, 20)
  return chain.type === 'cosmos' ? toBech32(chain.addressPrefix, bytes) : getAddress(bytesToHex(bytes))
}
