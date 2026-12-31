import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { wordlist } from '@scure/bip39/wordlists/english.js'

const words = new Set(wordlist)
const localDirs = new Set(['coverage', 'data', 'test-results', 'playwright-report', 'artifacts'])
const credentials =
  /(?:mnemonic|seed_?phrase|private_?key|secret(?:_?key)?|ip_hash_key|api_?(?:key|token))$/i
const publicName =
  /\bNEXT_PUBLIC_[A-Z0-9_]*(?:MNEMONIC|PRIVATE_?KEY|SECRET|SEED_?PHRASE|IP_HASH_KEY|API_?(?:KEY|TOKEN))[A-Z0-9_]*/i

// Flag word sequences without attempting to validate or derive a key.
function phraseOffset(text: string): number {
  let start = 0
  let end = 0
  let count = 0
  const normalized = text.replace(/\\[nrt]/g, '  ')
  for (const match of normalized.matchAll(/\b[a-z]{3,8}\b/gi)) {
    if (!words.has(match[0].toLowerCase())) {
      count = 0
      continue
    }
    if (!count || !/^\s+$/.test(normalized.slice(end, match.index))) {
      count = 0
      start = match.index
    }
    end = match.index + match[0].length
    if (++count >= 12) return start
  }
  return -1
}

function rules(root: string, name: string): string[] {
  const file = join(root, name)
  if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) return []
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
}

/** Scan the checkout and client artifacts. Never include matched text or raw errors in reports. */
export function scanFiles(root: string, secrets: string[] = []): string[] {
  const findings: string[] = []
  const known = secrets.filter(Boolean)
  try {
    const gitRules = rules(root, '.gitignore')
    const dockerRules = rules(root, '.dockerignore')
    if (
      !gitRules.includes('.env*') ||
      gitRules.some((r) => r.startsWith('!.env') && r !== '!.env.example')
    ) {
      findings.push('.gitignore: protect .env* except .env.example')
    }
    if (
      !dockerRules.includes('*') ||
      dockerRules.lastIndexOf('**/.env*') <= dockerRules.findLastIndex((r) => r.startsWith('!'))
    ) {
      findings.push('.dockerignore: deny files by default and exclude **/.env* after allowlisting')
    }

    // A downloaded source archive need not contain Git metadata.
    const git = spawnSync(
      'git',
      [
        '-c',
        'core.fsmonitor=false',
        'ls-files',
        '-z',
        '--cached',
        '--others',
        '--exclude-standard',
        '--',
        '.'
      ],
      {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024
      }
    )
    const listed = git.status === 0 ? new Set(git.stdout.split('\0')) : undefined
    if (!listed && existsSync(join(root, '.git'))) findings.push('Unable to inspect Git file list')

    function inspect(path: string, published: boolean) {
      const name = basename(path)
      const label = known.some((s) => path.includes(s))
        ? '[redacted path]'
        : path.replace(/[\x00-\x1f\x7f]/g, '?')
      if (/^\.env/i.test(name) && name !== '.env.example') {
        // Never read a local secret file, even if someone force-added it.
        if (published || listed?.has(path)) findings.push(`${label}: private environment file exposed`)
        return
      }
      if (/\.(?:p12|pfx|key)$/i.test(name)) {
        findings.push(`${label}: possible signing key file`)
        return
      }

      const bytes = readFileSync(join(root, path))
      if (known.some((secret) => bytes.includes(secret)))
        findings.push(`${label}: supplied secret found`)
      if (bytes.includes(0)) return
      const text = bytes.toString('utf8')
      const report = (offset: number, rule: string) => {
        if (offset >= 0) findings.push(`${label}:${text.slice(0, offset).split('\n').length}: ${rule}`)
      }
      report(text.search(/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/), 'private key block')
      report(text.search(publicName), 'unsafe public variable')
      report(phraseOffset(text), 'possible BIP39 mnemonic')
      // Arbitrary 32-byte hex values can also be public transaction hashes.
      report(
        text.search(
          /\b(?:key|pk|wallet|privateKeyToAccount|\w*private_?key)\b["']?\s*[:=(]\s*["']?(?:0x)?[\da-f]{64}\b/i
        ),
        'possible wallet private key'
      )
      for (const m of text.matchAll(/\b([\w$]+)["']?\s*[:=]\s*(["'`])([^"'\n\r`]+)\2/g)) {
        if (credentials.test(m[1])) {
          report(m.index, 'hardcoded credential')
          break
        }
      }
      if (name === '.env.example' || /\.(?:ya?ml|toml|env)$/i.test(name)) {
        for (const m of text.matchAll(/^[ \t]*(?:export[ \t]+)?([\w]+)[ \t]*[:=][ \t]*([^#\r\n]*)/gm)) {
          if (
            (credentials.test(m[1]) || (name === '.env.example' && /_RPC_URL$/i.test(m[1]))) &&
            !/^(?:''|""|\$\{.*\})?$/.test(m[2].trim())
          ) {
            report(m.index, 'nonempty secret setting')
            break
          }
        }
      }
    }

    function walk(dir: string) {
      for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
        const path = dir ? `${dir}/${entry.name}` : entry.name
        const published = /^(?:public|config|\.next\/static)(?:\/|$)/.test(path)
        if (published && entry.isSymbolicLink()) {
          findings.push('Unexpected symlink in public assets or configuration')
        } else if (entry.isDirectory()) {
          if (dir === '.next' && path !== '.next/static') continue
          if (entry.name === '.git' || (!published && entry.name === 'node_modules')) continue
          if (!listed && !dir && localDirs.has(entry.name)) continue
          walk(path)
        } else if (entry.isFile() && (published || !listed || listed.has(path))) {
          if (!listed && !published && /\.(?:db|sqlite|log|tsbuildinfo)(?:-.*)?$/i.test(entry.name))
            continue
          inspect(path, published)
        }
      }
    }
    walk('')
  } catch {
    findings.push('Unable to complete file inspection')
  }
  return findings
}
