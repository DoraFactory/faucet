import { constants, copyFileSync, lstatSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigurationError } from '../src/server/settings'

const names = ['site', 'chains']

// The upstream and deployment checks inspect this checkout, regardless of local runtime overrides.
export function checkConfigFiles(root: string, task: 'init' | 'upstream' | 'instance') {
  const dir = join(root, 'config')
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory())
    throw new ConfigurationError('Expected a local config directory')

  if (task === 'upstream') {
    const allowed = names.map((name) => name + '.example.json')
    if (readdirSync(dir).some((file) => !allowed.includes(file) && file !== '.DS_Store'))
      throw new ConfigurationError('Keep only the two example files in config on main')
  }

  const missing = []
  for (const name of names) {
    const example = join(dir, name + '.example.json')
    if (!lstatSync(example, { throwIfNoEntry: false })?.isFile())
      throw new ConfigurationError('Missing or unsafe config/' + name + '.example.json')
    if (task === 'upstream') continue
    const target = join(dir, name + '.json')
    const stat = lstatSync(target, { throwIfNoEntry: false })
    if (stat && !stat.isFile())
      throw new ConfigurationError('Expected a regular config/' + name + '.json')
    if (!stat) {
      if (task === 'instance')
        throw new ConfigurationError('Missing config/' + name + '.json. Run pnpm config:init on deploy.')
      missing.push({ name, example, target })
    }
  }
  for (const { name, example, target } of missing) {
    copyFileSync(example, target, constants.COPYFILE_EXCL)
    console.log('Created config/' + name + '.json')
  }
  return dir
}
