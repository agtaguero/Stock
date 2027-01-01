import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

// Restrict counters and fault injection to the dedicated Electron instance.
function descendants(root) {
  // /proc/.../children is optional (CONFIG_CHECKPOINT_RESTORE).
  const rows = execFileSync('ps', ['-e', '-o', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n')
  const children = new Map()
  for (const row of rows) {
    const [child, parent] = row.trim().split(/\s+/).map(Number)
    if (!children.has(parent)) children.set(parent, [])
    children.get(parent).push(child)
  }
  const set = new Set([root])
  for (const pid of set) for (const child of children.get(pid) ?? []) set.add(child)
  return set
}

export function instancePids(app) {
  return descendants(app.process().pid)
}

export function resources(app, roles) {
  const total = { processes: 0, pssKiB: 0, threads: 0, descriptors: 0 }
  for (const pid of instancePids(app)) {
    try {
      const dir = `/proc/${pid}`
      const classify = roles?.before(pid)
      const smaps = readFileSync(dir + '/smaps_rollup', 'utf8')
      const memory = smaps.match(/^Pss:\s+(\d+) kB$/m)
      assert.ok(memory, 'PSS counter unavailable')
      const fds = readdirSync(dir + '/fd').length
      const tasks = readdirSync(dir + '/task').length
      classify?.(smaps, tasks, fds)
      total.processes++
      total.pssKiB += Number(memory[1])
      total.threads += tasks
      total.descriptors += fds
    } catch (e) {
      if (!['ESRCH', 'ENOENT'].includes(e.code)) throw e
    }
  }
  assert.ok(total.processes >= 3, 'expected desktop, renderer and local backend')
  return roles ? { ...total, roles: roles.finish() } : total
}

export function restartChild({ app, home }) {
  // Never match by process name or port. The PID, parent and isolated profile
  // must all belong to the current test session.
  const parent = app.process().pid
  const children = [...descendants(parent)].filter(pid => {
    try {
      const dir = `/proc/${pid}`
      const cmd = readFileSync(dir + '/cmdline', 'utf8').split('\0')
      return (
        cmd.includes('--desktop') &&
        cmd.includes('--data-dir') &&
        cmd[cmd.indexOf('--data-dir') + 1] === join(home, 'local') &&
        Number(readFileSync(dir + '/status', 'utf8').match(/^PPid:\s+(\d+)$/m)?.[1]) === parent
      )
    } catch (e) {
      if (!['ESRCH', 'ENOENT'].includes(e.code)) throw e
      return false
    }
  })
  assert.equal(children.length, 1, 'the test owns exactly one local server')
  process.kill(children[0], 'SIGTERM')
  return children[0]
}
