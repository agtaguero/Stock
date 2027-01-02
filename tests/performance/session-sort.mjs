// Manual, offline renderer calculation. No app, network, user files or clock-dependent rows.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { sources } from './table-sort-sources.mjs'

const file = 'apps/desktop/renderer/quotes/sessionRows.ts'
const ties = process.argv[3] === '--ties'
const release = process.argv[3] === '--p19-11'
const includeEqual = ties || release
const baseBlob = ties
  ? '8d193d9dd434743af84e90369bb0ad83b5cd61e1'
  : '36bd10f30911739507ec727a2e1ad5fbeaae4e41'
const hash = text => createHash('sha256').update(text).digest('hex')
const mode = process.argv[2]
if (process.argv.length !== (includeEqual ? 4 : 3) || !['baseline', 'ab', 'ba'].includes(mode))
  throw Error('Usage: node tests/performance/session-sort.mjs baseline|ab|ba [--ties|--p19-11]')
const original = execFileSync('git', ['cat-file', 'blob', baseBlob], {
  encoding: 'utf8',
  env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
})
assert.equal(
  hash(original),
  ties
    ? 'ca8cbe178d592e9f4a0d228bcb240598219987b1be4df7365721a3734fc01eaf'
    : '46cb1ec0463c38343caeef7ceb2656621f94ee6ed11219cf42d927e9e35a5999',
)
const candidate = mode === 'baseline' ? null : readFileSync(file, 'utf8')
if (candidate !== null) assert.notEqual(candidate, original)
if (release) {
  const pinned = sources(['--p19-11'])
  assert.equal(hash(original), pinned.a)
  if (candidate !== null) assert.equal(hash(candidate), pinned.b)
}

// Only the standalone function from the identified source is needed. Neither
// version has module-level dependencies inside this function.
async function load(text) {
  const i = text.indexOf('export function selectRows(')
  const j = text.indexOf('export function compareDay(', i + 1)
  assert(i >= 0 && j > i)
  const code = stripTypeScriptTypes(text.slice(i, j))
  const module = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))
  return module.selectRows
}
const A = await load(original)
const B = candidate === null ? null : await load(candidate)
const seed = 20270102

function fixture(n, edge = false) {
  let x = seed
  const random = () => (x = (Math.imul(x, 1664525) + 1013904223) >>> 0)
  const prefixes = ['600', '000', '601', '002', '603', '300']
  const rows = Array.from({ length: n }, (_, i) => {
    const code =
      n === 5500 ? prefixes[i % 6] + String(Math.floor(i / 6) + 1).padStart(3, '0') : String(600000 + i)
    const symbol = code + (code.startsWith('6') ? '.SH' : '.SZ')
    const prior = edge ? 99999997 - i : 300 + (random() % 19701)
    const change = edge ? 1 : i % 31 ? Math.round((prior * ((random() % 4001) - 2000)) / 10000) : 0
    const close = prior + change
    return {
      entry: {
        symbol,
        openFen: prior,
        highFen: Math.max(prior, close),
        lowFen: Math.min(prior, close),
        closeFen: close,
        priorFen: !edge && !(i % 41) ? null : prior,
        shares: 100 * (i + 1),
        amountFen: i % 37 ? (random() % 10000) * 100 : null,
      },
      pinned: false,
      key: '',
      name: '',
    }
  })
  for (let i = n - 1; i > 0; i--) {
    const j = random() % (i + 1)
    const temp = rows[i]
    rows[i] = rows[j]
    rows[j] = temp
  }
  return rows
}

// Exact, separate reference. Precompute integer operands before sorting,
// and compare every row of each timed result by identity outside the timer.
function reference(rows, order) {
  const sorted = rows.map(row => ({
    row,
    key: row.entry.symbol,
    n: BigInt(row.entry.closeFen),
    d: BigInt(row.entry.priorFen ?? 0),
    cash: row.entry.amountFen ?? -1,
  }))
  sorted.sort((a, b) => {
    const tie = a.key < b.key ? -1 : a.key > b.key ? 1 : 0
    if (order === 'code') return tie
    if (order === 'amount') return b.cash - a.cash || tie
    if (!a.d || !b.d) return Number(!a.d) - Number(!b.d) || tie
    const lhs = a.n * b.d,
      rhs = a.d * b.n
    if (lhs === rhs) return tie
    return (lhs > rhs ? 1 : -1) * (order === 'gains' ? -1 : 1)
  })
  return sorted.map(x => x.row)
}

const regular = fixture(5500),
  large = fixture(20000),
  edge = fixture(5500, true)
// Force every comparison to need a symbol, even for the numeric sort keys.
const equal = includeEqual
  ? regular.map(r => ({ ...r, entry: { ...r.entry, priorFen: r.entry.closeFen, amountFen: 10000 } }))
  : []
const samples = [
  ['regular', regular, 'gains'],
  ['regular', regular, 'declines'],
  ['large', large, 'gains'],
  ['large', large, 'declines'],
  ['edge', edge, 'gains'],
  ['regular', regular, 'code'],
  ['regular', regular, 'amount'],
  ...(includeEqual
    ? [
        ['equal', equal, 'gains'],
        ['equal', equal, 'amount'],
      ]
    : []),
].map(([name, rows, order]) => ({
  name,
  rows,
  order,
  expected: reference(rows, order),
  starts: '',
  a: [],
  b: [],
}))
const run = (fn, sample) => fn(sample.rows, 'all', '', sample.order)
const check = (actual, expected) => {
  assert.equal(actual.length, expected.length)
  for (let i = 0; i < actual.length; i++)
    if (actual[i] !== expected[i]) throw Error('Wrong position ' + i)
}
const clock = () => process.hrtime.bigint()
const micros = start => Math.round(Number(clock() - start) / 1000)
const stat = () =>
  Object.fromEntries(
    readFileSync('/sys/fs/cgroup/cpu.stat', 'utf8')
      .trim()
      .split('\n')
      .map(line => line.split(' '))
      .map(([k, v]) => [k, Number(v)]),
  )
function startCpu() {
  const first = stat(),
    processStart = process.cpuUsage(),
    time = clock()
  return () => {
    const elapsedUs = micros(time),
      cpu = process.cpuUsage(processStart),
      last = stat()
    const processUs = cpu.user + cpu.system
    const groupUs = last.usage_usec - first.usage_usec
    return {
      elapsedUs,
      processUs,
      groupUs,
      otherCores: Number(((groupUs - processUs) / elapsedUs).toFixed(3)),
      periods: last.nr_periods - first.nr_periods,
      throttled: last.nr_throttled - first.nr_throttled,
      throttledUs: last.throttled_usec - first.throttled_usec,
    }
  }
}
const idle = startCpu()
await new Promise(resolve => setTimeout(resolve, 600))
const background = idle()
if (background.otherCores > 0.75 || background.throttled > 0) {
  console.error('Background load before measurement', JSON.stringify(background))
  process.exit(3)
}
const rounds = B ? 42 : 14
const warmup = 4
for (const sample of samples) {
  for (let i = 0; i < warmup; i++) {
    check(run(A, sample), sample.expected)
    if (B) check(run(B, sample), sample.expected)
  }
}
const started = new Date().toISOString()
const stop = startCpu()
function measure(fn, sample, times) {
  const begin = clock()
  const result = run(fn, sample)
  times.push(micros(begin))
  return result
}
for (let round = 0; round < rounds; round++) {
  for (let j = 0; j < samples.length; j++) {
    const k = (j + round) % samples.length
    const s = samples[k]
    const bFirst = B && (round + k + Number(mode === 'ba')) % 2 === 1
    s.starts += bFirst ? 'B' : 'A'
    const first = bFirst ? measure(B, s, s.b) : measure(A, s, s.a)
    const second = B && (bFirst ? measure(A, s, s.a) : measure(B, s, s.b))
    check(first, s.expected)
    if (second) check(second, s.expected)
  }
}
const loadStats = stop()
const percentiles = times => {
  const sorted = [...times].sort((a, b) => a - b)
  return [0.5, 0.95].map(p => sorted[Math.ceil(p * sorted.length) - 1])
}
const groups = samples.map(({ name, rows, order, starts, a, b }) => ({
  name,
  rows: rows.length,
  order,
  starts,
  aUs: a,
  bUs: b,
  a50_95: percentiles(a),
  b50_95: B ? percentiles(b) : null,
  wins: b.filter((x, i) => x < a[i]).length,
  losses: b.filter((x, i) => x > a[i]).length,
}))
console.log(
  JSON.stringify({
    mode,
    started,
    node: process.version,
    v8: process.versions.v8,
    baseBlob,
    original: hash(original),
    candidate: candidate && hash(candidate),
    seed,
    rounds,
    warmup,
    quota: readFileSync('/sys/fs/cgroup/cpu.max', 'utf8').trim(),
    background,
    loadStats,
    groups,
  }),
)
