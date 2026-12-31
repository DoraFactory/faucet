import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { wordlist } from '@scure/bip39/wordlists/english.js'
import { scanFiles } from '../scripts/security'

describe('credential exposure checks', () => {
  let root: string
  const sample = 'unit-test-only-' + 'z'.repeat(16)
  const hex = '0x' + 'ab'.repeat(32)
  const publicVar = ['NEXT', 'PUBLIC', 'WALLET', 'PRIVATE', 'KEY'].join('_')

  function write(path: string, contents: string) {
    const absolute = join(root, path)
    mkdirSync(dirname(absolute), { recursive: true })
    writeFileSync(absolute, contents)
  }

  function git(...args: string[]) {
    execFileSync('git', args, { cwd: root, stdio: 'pipe' })
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'faucet-security-'))
    write('.gitignore', '.env*\n!.env.example\n.next/\nconfig/chains.json\n')
    write('.dockerignore', '*\n!src/**\n**/.env*\n')
  })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('accepts variable references and transaction hashes, skipping real local env files', () => {
    write('.env.example', 'WALLET_MNEMONIC=\nTURNSTILE_SECRET_KEY=\n')
    write('.env.local', 'LIVE_MNEMONIC=' + sample)
    write(
      'config/chains.json',
      JSON.stringify({ mnemonicEnv: 'DEMO_MNEMONIC', privateKeyEnv: 'WALLET_KEY' })
    )
    write('src/index.ts', 'const mnemonic = process.env.WALLET_MNEMONIC; const hash = "' + hex + '"')
    write('node_modules/package/bundle.js', sample)
    symlinkSync(join(root, '.env.local'), join(root, 'ignored-link'))
    expect(scanFiles(root, [sample, ''])).toEqual([])
    git('init', '-q')
    expect(scanFiles(root, [sample])).toEqual([])
    git('add', '-f', '.env.local')
    const findings = scanFiles(root, [sample])
    expect(findings).toEqual(['.env.local: private environment file exposed'])
  })

  it('detects leaked runtime values even in ignored client chunks or config, without reporting them', () => {
    git('init', '-q')
    write('.next/server/app.js', sample)
    write('.next/static/chunks/page.js', 'let a=' + JSON.stringify(sample))
    write('config/chains.json', JSON.stringify({ rpc: 'https://example.test/' + sample }))
    write('public/.env', sample)
    const findings = scanFiles(root, [sample])
    expect(findings).toHaveLength(3)
    expect(findings.join('\n')).toContain('.next/static/chunks/page.js')
    expect(findings.join('\n')).toContain('config/chains.json')
    expect(findings.join('\n')).toContain('public/.env')
    expect(findings.join('\n')).not.toContain(sample)
  })

  it('flags unlabelled mnemonic words across lines without including any source excerpt', () => {
    const tokens = wordlist.slice(20, 32)
    write('README.md', 'Example:\n' + tokens.slice(0, 6).join(' ') + '\n' + tokens.slice(6).join(' '))
    expect(scanFiles(root)).toEqual(['README.md:2: possible BIP39 mnemonic'])
  })

  it('does not follow symlinks from the public directory into secret files', () => {
    write('.env.local', sample)
    mkdirSync(join(root, 'public'))
    symlinkSync(join(root, '.env.local'), join(root, 'public', 'asset'))
    expect(scanFiles(root, [sample])).toEqual(['Unexpected symlink in public assets or configuration'])
  })

  it('detects a key block, wallet literals, public secret names and unsafe example settings', () => {
    write('keys.txt', ['-----BEGIN', 'EC PRIVATE KEY-----'].join(' '))
    write('src/signer.ts', 'privateKeyToAccount("' + hex + '")')
    write('public/app.js', 'window.x = process.env.' + publicVar)
    write('config/wallet.json', JSON.stringify({ mnemonic: sample }))
    write('.env.example', 'TURNSTILE_SECRET_KEY=' + sample)
    const report = scanFiles(root).join('\n')
    for (const reason of [
      'private key block',
      'wallet private key',
      'unsafe public variable',
      'hardcoded credential',
      'nonempty secret setting'
    ]) {
      expect(report).toContain(reason)
    }
    for (const value of [sample, hex, publicVar]) expect(report).not.toContain(value)
  })

  it('fails missing or overridden env protections', () => {
    write('.gitignore', '.env*\n!.env.local\n')
    write('.dockerignore', '*\n**/.env*\n!.env.production\n')
    const report = scanFiles(root).join('\n')
    expect(report).toContain('.gitignore')
    expect(report).toContain('.dockerignore')
  })
})
