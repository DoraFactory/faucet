import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkConfigFiles } from '../scripts/config-files'

describe('fork configuration files', () => {
  let root: string
  const file = (name: string) => join(root, 'config', name)
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'faucet-fork-'))
    mkdirSync(join(root, 'config'))
    for (const name of ['site.example.json', 'chains.example.json'])
      copyFileSync(join('config', name), file(name))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('keeps examples on main and requires both public files on deploy', () => {
    expect(checkConfigFiles(root, 'upstream')).toBe(join(root, 'config'))
    expect(() => checkConfigFiles(root, 'instance')).toThrow('site.json')
    writeFileSync(file('site.json'), '{}')
    expect(() => checkConfigFiles(root, 'upstream')).toThrow('only the two example files')
    expect(() => checkConfigFiles(root, 'instance')).toThrow('chains.json')
    expect(existsSync(file('chains.json'))).toBe(false)
  })

  it('initializes only missing files and preserves operator settings across repeated runs', () => {
    const brand = '{"name":"My network"}'
    writeFileSync(file('site.json'), brand)
    checkConfigFiles(root, 'init')
    const original = readFileSync(file('chains.example.json'), 'utf8')
    expect(readFileSync(file('chains.json'), 'utf8')).toBe(original)
    writeFileSync(file('chains.example.json'), '{"chains":[]}')
    checkConfigFiles(root, 'init')
    expect(readFileSync(file('site.json'), 'utf8')).toBe(brand)
    expect(readFileSync(file('chains.json'), 'utf8')).toBe(original)
    expect(checkConfigFiles(root, 'instance')).toBe(join(root, 'config'))
  })

  it('rejects redirected configuration paths before copying either file', () => {
    symlinkSync(file('chains.example.json'), file('chains.json'))
    expect(() => checkConfigFiles(root, 'init')).toThrow('regular config/chains.json')
    expect(existsSync(file('site.json'))).toBe(false)
    writeFileSync(file('site.json'), '{}')
    expect(() => checkConfigFiles(root, 'instance')).toThrow('regular config/chains.json')
  })
})
