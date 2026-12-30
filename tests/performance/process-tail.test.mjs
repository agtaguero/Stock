import { test } from 'node:test'
import assert from 'node:assert/strict'
import { position, present, readMemory, roleOf } from './process-tail.mjs'

test('mark disappearance, exit and reuse of the reference root without hiding read errors', () => {
  const base = { pid: 99, parent: 3, key: '99-101' }
  const found = fields => present(base, () => ({ ...base, state: 'S', ...fields }))
  assert.ok(found({}))
  for (const changed of [{ state: 'Z' }, { state: 'X' }, { key: '99-110' }, { parent: 1 }])
    assert.equal(found(changed), false)
  const missing = code =>
    present(base, () => {
      throw Object.assign(new Error('read failure'), { code })
    })
  assert.equal(missing('ENOENT'), false)
  assert.equal(missing('ESRCH'), false)
  assert.throws(() => missing('EACCES'), /read failure/)
})

test('window, utility, two fork helpers and service are separate even with process titles', () => {
  assert.equal(roleOf('/opt/test\0--profile\0', true), 'main')
  for (const sep of [' ', '\0']) {
    for (const kind of ['renderer', 'zygote', 'utility', 'gpu-process']) {
      assert.equal(
        roleOf('test' + sep + '--type=' + kind + sep + 'more', false),
        kind === 'gpu-process' ? 'gpu' : kind,
      )
    }
    assert.equal(roleOf(['test', '--data-dir', 'local', '--desktop'].join(sep), false), 'server')
  }
  for (const args of [
    'test --desktop',
    'test --type=something',
    'test --type=renderer-backup',
    'unrelated',
  ]) {
    assert.throws(() => roleOf(args, false))
  }
  assert.throws(() => roleOf('test --type=zygote', true))
})

test('read the specified proportional fields, without accidental partial name matches', () => {
  const text =
    'Pss_Dirty:       300 kB\nPss:   2035 kB\nPss_File: 18 kB\nPss_Shmem:     0 kB\nPss_Anon: 2017 kB\n'
  assert.deepEqual(readMemory(text), [2035, 2017, 18, 0])
  for (const invalid of ['WrongPss:', 'Pss_Anon:', 'Rss:'])
    assert.throws(() => readMemory(text.replace('Pss:', invalid)))
  assert.throws(() => readMemory(text.replace('2017 kB', '2017 MB')))
})

test('use the last completed record and preserve the idle reference across another write', () => {
  const idle = { cycle: 420, phase: 'idle', ms: 25201000 }
  const play = { cycle: 421, phase: 'playing', ms: 25202300 }
  const review = { cycle: 421, phase: 'review', ms: 25238000 }
  assert.deepEqual(position([idle, play], 2300, 46000), {
    cycle: 421,
    phase: 'playing',
    prior_ms: 25201000,
    anchor_ms: 25202300,
    offset_ms: 45000,
  })
  assert.equal(position([idle, play, review], 38000, 56000).offset_ms, 55000)
  assert.equal(position([idle], 1000, 1000).offset_ms, 0)
  assert.throws(() => position([play, review], 38000, 56000))
  assert.throws(() => position([idle, { ...play, cycle: 422 }], 2300, 46000))
  assert.throws(() => position([idle], 1000, 92000))
  assert.throws(() => position([idle], 3000, 1000))
})
