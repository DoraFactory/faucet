import { lstatSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

// Container and Railway deployments keep SQLite, its WAL and its shared-memory
// file together at the root of a dedicated, writable volume.
export function validDataMount(mounts: string) {
  return mounts.split('\n').some((line) => {
    const [fields, device] = line.split(' - ')
    const parts = fields.split(' ')
    return (
      parts[4] === '/data' &&
      parts[5]?.split(',').includes('rw') &&
      Boolean(device) &&
      !['tmpfs', 'ramfs', 'overlay'].includes(device.split(' ')[0])
    )
  })
}

export function validateStorage(path: string) {
  if (!path || path === ':memory:' || path.startsWith('file:')) return false
  const railway =
    process.env.RAILWAY_PROJECT_ID ||
    process.env.RAILWAY_ENVIRONMENT_ID ||
    process.env.RAILWAY_VOLUME_MOUNT_PATH
  if (!railway && process.env.FAUCET_CONTAINER !== '1') return true
  if (railway && process.env.RAILWAY_VOLUME_MOUNT_PATH !== '/data') return false
  if (dirname(resolve(path)) !== '/data' || resolve(path) !== path) return false
  try {
    if (
      !lstatSync('/data').isDirectory() ||
      !validDataMount(readFileSync('/proc/self/mountinfo', 'utf8'))
    )
      return false
    return ['', '-wal', '-shm', '-journal'].every((suffix) => {
      const stat = lstatSync(path + suffix, { throwIfNoEntry: false })
      return !stat || stat.isFile()
    })
  } catch {
    return false
  }
}
