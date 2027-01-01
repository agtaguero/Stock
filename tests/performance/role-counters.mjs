// Same smaps_rollup sample for the total and each role. Keep process identifiers in memory only.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { identity, readMemory, roleOf } from './process-tail.mjs'

const roles = ['main', 'renderer', 'gpu', 'utility', 'zygote', 'server']
const group = () => Object.fromEntries(roles.map(k => [k, []]))
const command = pid => readFileSync('/proc/' + pid + '/cmdline', 'utf8')

function exclusive(raw) {
  const pages = ['Private_Clean', 'Private_Dirty'].map(k => {
    const value = raw.match(new RegExp('^' + k + ':\\s+(\\d+) kB$', 'm'))
    assert.ok(value, 'missing private count')
    return Number(value[1])
  })
  const total = pages[0] + pages[1]
  assert.ok(Number.isSafeInteger(total))
  return total
}

export function roleMonitor(root, lookup = identity, readCommand = command) {
  let prior
  return phase => {
    if (!['start', 'review', 'idle', 'end'].includes(phase)) return
    const names = group()
    const memory = Object.fromEntries(roles.map(name => [name, Array(8).fill(0)]))
    return {
      // The PID set comes only from the root of the test-owned app, never an external argument.
      before(pid) {
        const key = lookup(pid).key
        const name = roleOf(readCommand(pid), pid === root)
        return (raw, tasks, fds) => {
          assert.ok(lookup(pid).key === key, 'process identity changed during collection')
          const values = [1, ...readMemory(raw), exclusive(raw), tasks, fds]
          assert.ok(!names[name].includes(key), 'duplicate role member')
          names[name].push(key)
          values.forEach((n, i) => {
            memory[name][i] += n
          })
        }
      },
      finish() {
        const changed = []
        for (const name of roles) {
          names[name].sort()
          if (prior && prior[name].join() !== names[name].join()) changed.push(name)
        }
        // The review checkpoint does not consume a change that must also show up at idle.
        if (phase === 'start' || phase === 'idle') prior = names
        return { memory, changed }
      },
    }
  }
}
