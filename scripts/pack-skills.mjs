import { mkdirSync, lstatSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve, join } from 'node:path'

const output = resolve('artifacts')
mkdirSync(output, { recursive: true })
const temporary = mkdtempSync(join(output, 'skills-'))
const root = resolve('.agents/skills')
try {
  for (const name of ['faucet-setup', 'faucet-security', 'faucet-deploy', 'faucet-sync']) {
    // Package only the two reviewed inputs. Ignore local editor files and secret files.
    const files = [name + '/SKILL.md', name + '/agents/openai.yaml']
    for (const file of files) {
      if (!lstatSync(join(root, file)).isFile()) throw Error('Missing packaged file: ' + file)
    }
    const zip = join(temporary, name + '.zip')
    execFileSync('zip', ['-Xq', zip, ...files], { cwd: root })
    renameSync(zip, join(output, name + '.zip'))
    console.log('Created artifacts/' + name + '.zip')
  }
} finally {
  rmSync(temporary, { recursive: true, force: true })
}
