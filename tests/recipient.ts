import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import type { Chain } from '../src/config/schema'

// Keep the SDK's CommonJS/ESM boundary under Node's loader in Playwright.
const { toBech32 } = createRequire(import.meta.url)(
  '@cosmjs/encoding'
) as typeof import('@cosmjs/encoding')

// Disposable recipients for offline tests. No corresponding signer is created.
export function randomRecipient(chain: Chain): string {
  const bytes = randomBytes(20)
  return chain.type === 'cosmos' ? toBech32(chain.addressPrefix, bytes) : '0x' + bytes.toString('hex')
}
