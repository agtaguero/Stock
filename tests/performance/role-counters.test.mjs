import { test } from 'node:test'
import assert from 'node:assert/strict'
import { roleMonitor } from './role-counters.mjs'

const sample =
  'Pss:   2035 kB\nPss_File: 18 kB\nPss_Shmem: 0 kB\nPss_Anon: 2017 kB\nPrivate_Clean: 12 kB\nPrivate_Dirty: 1203 kB\n'
const keys = pid => ({ key: 'never-export-' + pid })
const commands = pid =>
  pid === 1
    ? 'main'
    : pid < 4
      ? 'helper --type=zygote'
      : pid === 4
        ? 'window --type=renderer'
        : 'worker --desktop --data-dir local'
test('Classify one sample and retain identity changes only as role names', () => {
  const watch = roleMonitor(1, keys, commands)
  assert.equal(watch('playing'), undefined)
  assert.equal(watch('multiple'), undefined)
  const observe = (phase, server) => {
    const group = watch(phase)
    for (const pid of [1, 3, 2, 4, server]) group.before(pid)(sample, 2, 3)
    const result = group.finish()
    assert.doesNotMatch(JSON.stringify(result), /never-export|local|worker|window|--/)
    return result
  }
  const first = observe('start', 5)
  assert.deepEqual(first.changed, [])
  for (const name of ['main', 'renderer', 'server'])
    assert.deepEqual(first.memory[name], [1, 2035, 2017, 18, 0, 1215, 2, 3])
  assert.deepEqual(first.memory.zygote, [2, 4070, 4034, 36, 0, 2430, 4, 6])
  assert.deepEqual(first.memory.utility, Array(8).fill(0))
  assert.deepEqual(observe('review', 6).changed, ['server'])
  assert.deepEqual(observe('idle', 6).changed, ['server'])
  assert.deepEqual(observe('idle', 6).changed, [])
  assert.deepEqual(observe('end', 6).changed, [])
})
test('Reject unknown child, stale identity, duplicate, and incomplete role readings', () => {
  const group = roleMonitor(1, keys, commands)('start')
  for (const key of ['Pss_Anon', 'Private_Clean', 'Private_Dirty']) {
    assert.throws(() => group.before(1)(sample.replace(key, 'ignored'), 1, 1))
  }
  group.before(1)(sample, 1, 1)
  assert.throws(() => group.before(1)(sample, 1, 1))
  assert.throws(() => roleMonitor(1, keys, () => 'unknown')('idle').before(2))
  let id = 0
  const changed = roleMonitor(1, () => ({ key: String(id++) }), commands)('review')
  assert.throws(() => changed.before(1)(sample, 1, 1))
})
