// Recheck paired, offline P1.9.10–P1.9.11 runs before printing combined statistics.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { sources } from './table-sort-sources.mjs'

const records = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const sorts = [
  ['regular', 5500, 'gains'],
  ['regular', 5500, 'declines'],
  ['large', 20000, 'gains'],
  ['large', 20000, 'declines'],
  ['edge', 5500, 'gains'],
  ['regular', 5500, 'code'],
  ['regular', 5500, 'amount'],
  ['equal', 5500, 'gains'],
  ['equal', 5500, 'amount'],
]
const digest = sources(['--p19-11'])
function stats(list) {
  const sorted = [...list].sort((a, b) => a - b)
  return [sorted[Math.ceil(list.length / 2) - 1], sorted[Math.ceil(0.95 * list.length) - 1]]
}

assert.deepEqual(
  records.map(r => r.mode),
  ['ab', 'ba'],
)
for (const [pass, r] of records.entries()) {
  assert.equal(r.seed, 20270102)
  assert.equal(r.baseBlob, '36bd10f30911739507ec727a2e1ad5fbeaae4e41')
  assert.equal(r.original, digest.a)
  assert.equal(r.candidate, digest.b)
  assert.equal(r.rounds, 42)
  assert.equal(r.warmup, 4)
  assert.equal(r.node, records[0].node)
  assert.equal(r.v8, records[0].v8)
  assert.equal(r.quota, records[0].quota)
  for (const load of [r.background, r.loadStats]) {
    assert.equal(load.throttled, 0)
    assert.equal(load.throttledUs, 0)
    assert.ok(load.elapsedUs > 0 && load.otherCores <= 0.75)
    assert.equal(load.otherCores, Number(((load.groupUs - load.processUs) / load.elapsedUs).toFixed(3)))
  }
  assert.deepEqual(
    r.groups.map(g => [g.name, g.rows, g.order]),
    sorts,
  )
  for (const [i, g] of r.groups.entries()) {
    assert.equal(g.starts, ((pass + i) % 2 ? 'BA' : 'AB').repeat(21))
    for (const [us, summary] of [
      [g.aUs, g.a50_95],
      [g.bUs, g.b50_95],
    ]) {
      assert.equal(us.length, r.rounds)
      assert.ok(us.every(n => Number.isSafeInteger(n) && n > 0))
      assert.deepEqual(stats(us), summary)
    }
    assert.equal(g.wins, g.aUs.filter((us, j) => us > g.bUs[j]).length)
    assert.equal(g.losses, g.aUs.filter((us, j) => us < g.bUs[j]).length)
  }
}

console.log('input order A50_ms B50_ms change_pct A95_ms B95_ms faster equal slower')
const ms = n => (n / 1000).toFixed(3)
for (const [i, [name, , order]] of sorts.entries()) {
  const [x, y] = records.map(r => r.groups[i])
  const [a, ap] = stats(x.aUs.concat(y.aUs))
  const [b, bp] = stats(x.bUs.concat(y.bUs))
  const faster = x.wins + y.wins,
    slower = x.losses + y.losses
  console.log(
    name,
    order,
    ms(a),
    ms(b),
    ((b / a - 1) * 100).toFixed(1),
    ms(ap),
    ms(bp),
    faster,
    84 - faster - slower,
    slower,
  )
}
