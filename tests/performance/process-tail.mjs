// Read-only Linux counters for two *existing* isolated P1.7 endurance tests.
// Do not inject code, request garbage collection, take heap dumps or change the clients.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { closeSync, fstatSync, openSync, readFileSync, readSync } from 'node:fs'
import { basename, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

const expected = { main: 1, renderer: 1, gpu: 1, utility: 1, zygote: 2, server: 1 }
const counters = ['Pss', 'Pss_Anon', 'Pss_File', 'Pss_Shmem']

export function readMemory(text) {
  return counters.map(key => {
    const match = text.match(new RegExp('^' + key + ':\\s+(\\d+) kB$', 'm'))
    assert.ok(match, 'missing memory counter')
    const n = Number(match[1])
    assert.ok(Number.isSafeInteger(n))
    return n
  })
}

export function roleOf(command, root) {
  const text = command.replaceAll('\0', ' ')
  const type = text.match(/(?:^|\s)--type=([a-z-]+)(?=\s|$)/)?.[1]
  if (root) {
    assert.ok(!type, 'unexpected main process')
    return 'main'
  }
  if (type === 'gpu-process') return 'gpu'
  if (['renderer', 'utility', 'zygote'].includes(type)) return type
  assert.ok(
    !type && /(?:^|\s)--desktop(\s|$)/.test(text) && /(?:^|\s)--data-dir(\s|$)/.test(text),
    'unknown process',
  )
  return 'server'
}

function read(pid, file) {
  return readFileSync('/proc/' + pid + '/' + file, 'utf8')
}
export function identity(pid) {
  const stat = read(pid, 'stat')
  const fields = stat.slice(stat.lastIndexOf(')') + 2).split(/\s+/)
  assert.ok(/^\d+$/.test(fields[19]))
  return { parent: Number(fields[1]), key: pid + '-' + fields[19], state: fields[0] }
}
// A process sharing file-backed pages can leave while the independent mixed
// workload continues. Keep a presence marker, never a PID, even after pairing ends.
export function present(run, lookup = identity) {
  try {
    const info = lookup(run.pid)
    return info.key === run.key && info.parent === run.parent && !['Z', 'X'].includes(info.state)
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ESRCH') return false
    throw e
  }
}
function client(pid, mode) {
  assert.ok(Number.isSafeInteger(pid) && pid > 1)
  const { parent, key } = identity(pid)
  const cmd = read(pid, 'cmdline').split('\0')
  assert.equal(cmd[0], process.env.GUANCHAO_APP)
  const test = read(parent, 'cmdline').split('\0')
  const driver = mode === 'mixed' ? 'soak.mjs' : 'continuous.mjs'
  const index = test.findIndex(x => x.endsWith('tests/performance/' + driver))
  assert.ok(index > 0 && basename(test[0]) === 'node', 'expected the dedicated test driver')
  if (mode === 'mixed') {
    assert.ok(
      test[index + 1] === '28800' && test[index + 2] === '60' && test.includes('--review-references'),
    )
  } else assert.equal(test[index + 1], 'bridge')
  return { pid, parent, key, prior: undefined }
}

function snapshot(run) {
  const ids = new Set([run.pid])
  const children = new Map()
  for (const entry of execFileSync('ps', ['-e', '-o', 'pid=,ppid='], { encoding: 'utf8' })
    .trim()
    .split('\n')) {
    const [pid, parent] = entry.trim().split(/\s+/).map(Number)
    if (!children.has(parent)) children.set(parent, [])
    children.get(parent).push(pid)
  }
  for (const pid of ids) for (const child of children.get(pid) ?? []) ids.add(child)
  assert.equal(ids.size, 7, 'sample requires one settled window')
  const readings = Object.fromEntries(Object.keys(expected).map(k => [k, [0, 0, 0, 0]]))
  const seen = Object.fromEntries(Object.keys(expected).map(k => [k, []]))
  for (const pid of ids) {
    const info = identity(pid)
    if (pid === run.pid) assert.ok(info.key === run.key && info.parent === run.parent)
    else assert.ok(ids.has(info.parent))
    const role = roleOf(read(pid, 'cmdline'), pid === run.pid)
    const mem = readMemory(read(pid, 'smaps_rollup'))
    assert.equal(identity(pid).key, info.key)
    seen[role].push(info.key)
    for (const [i, k] of mem.entries()) readings[role][i] += k
  }
  const changed = []
  for (const [role, n] of Object.entries(expected)) {
    assert.equal(seen[role].length, n)
    seen[role].sort()
    if (run.prior && seen[role].join() !== run.prior[role].join()) changed.push(role)
  }
  run.prior = seen
  return { readings, changed }
}

// Estimate position in the current cycle from the newest complete line and
// local write time. No sleeps or file operations run on an application thread.
export function position(rows, mtimeMs, now) {
  const latest = rows.at(-1)
  const last = rows.findLast(row => row.phase === 'idle')
  assert.ok(
    latest && last && last.cycle > 0 && latest.cycle >= last.cycle && latest.cycle <= last.cycle + 1,
  )
  const age = now - mtimeMs
  assert.ok(age >= -100 && age < 90000, 'log clock unavailable or stale')
  return {
    cycle: last.cycle + 1,
    prior_ms: last.ms,
    anchor_ms: latest.ms,
    offset_ms: Math.round(latest.ms - last.ms + age),
    phase: latest.phase,
  }
}

function tail(file) {
  const fd = openSync(file, 'r')
  try {
    const { size, mtimeMs } = fstatSync(fd)
    const n = Math.min(8192, size)
    const buffer = Buffer.alloc(n)
    assert.equal(readSync(fd, buffer, 0, n, size - n), n)
    const lines = buffer.toString('utf8').split('\n')
    if (size > n) lines.shift()
    if (lines.pop() !== '') return null
    return { rows: lines.map(s => JSON.parse(s)), mtimeMs }
  } finally {
    closeSync(fd)
  }
}

async function completed(file) {
  for (let i = 0; i < 10; i++) {
    const value = tail(file)
    if (value) return value
    await delay(25)
  }
  throw new Error('incomplete last row')
}

async function clock(file) {
  const { rows, mtimeMs } = await completed(file)
  return position(rows, mtimeMs, Date.now())
}

async function lastTick(file) {
  const { rows } = await completed(file)
  const tick = rows.findLast(r => r.kind === 'tick')
  assert.ok(tick && Number.isSafeInteger(tick.sequence))
  return tick.sequence
}

async function waitUntil(file, cycle, target) {
  for (;;) {
    const stamp = await clock(file)
    const ms = (cycle - stamp.cycle) * 60000 + target * 1000 - stamp.offset_ms
    assert.ok(ms >= -1500 && cycle >= stamp.cycle, 'target already passed')
    if (ms > 0) {
      await delay(Math.min(ms, 61000))
      continue
    }
    assert.equal(stamp.cycle, cycle)
    assert.equal(stamp.phase, (cycle - 1) % 5 === 0 ? 'review' : 'playing')
    return stamp
  }
}

async function main() {
  assert.ok(process.platform === 'linux' && process.env.GUANCHAO_TEST_CONTAINER === '1')
  const [dir, pid, other, option] = process.argv.slice(2)
  assert.ok(dir && pid !== other && (!option || option === '--check'))
  const mixed = client(Number(pid), 'mixed'),
    bridge = client(Number(other), 'bridge')
  const log = join(dir, 'soak.jsonl'),
    reference = join(dir, 'bridge.jsonl')
  if (option) {
    const stamp = await clock(log)
    const seq = await lastTick(reference)
    assert.ok(Math.abs(seq * 1000 - stamp.prior_ms - stamp.offset_ms) <= 15000, 'unpaired clocks')
    for (const c of [mixed, bridge]) {
      assert.ok(present(c))
      const values = Object.values(snapshot(c).readings)
      assert.ok(values.every(([p, a, f, s]) => p > 0 && Math.abs(p - a - f - s) <= 6))
    }
    console.log('Both test clients and their process counters are readable.')
    return
  }
  for (let cycle = 420; cycle <= 479; cycle++) {
    for (const target of [45, 55]) {
      const stamp = await waitUntil(log, cycle, target)
      const start = process.hrtime.bigint()
      const before = present(bridge)
      const row = { ...stamp, target, mixed: snapshot(mixed) }
      if (cycle <= 459) {
        row.sequence = await lastTick(reference)
        row.bridge = snapshot(bridge)
      }
      const afterBridge = present(bridge)
      assert.ok(before || !afterBridge)
      row.bridge_state = afterBridge ? 'present' : before ? 'leaving' : 'absent'
      row.cost_us = Number((process.hrtime.bigint() - start) / 1000n)
      const after = await clock(log)
      assert.ok(
        after.cycle === cycle && after.anchor_ms === stamp.anchor_ms && after.offset_ms < 59000,
        'unstable interval',
      )
      console.log(JSON.stringify(row))
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main()
