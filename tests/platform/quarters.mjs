// Reconcile synthetic cumulative and standalone amounts. Never call a model or the network.
import assert from 'node:assert/strict'
import { audit as q } from '../../infrastructure/packaging/quarters/audit.mjs'

const now = Date.parse('2025-04-26T01:00:00Z')
const [header, ...rows] = q.example().trimEnd().split('\n')
const make = list => header + '\n' + list.join('\n') + '\n'
const extract = (text = q.example()) => q.parse(text, now)
const compare = (text = q.example()) => q.compare(extract(text), '20250426', '20250427', now)
const change = (index, pairs) => {
  const cells = rows[index].split(',')
  for (const [column, value] of Object.entries(pairs)) cells[column] = value
  return cells.join(',')
}
const singles = view => view.points.map(r => q.show(r.single))
const old = ['300000.00', '600000.00', '-200000.00', '']
const latest = ['-100000.00', '600000.00', '-200000.00', '500000.00']
const full = compare()
assert.equal(full.first.count, 3)
assert.equal(full.last.count, 7)
assert.equal(q.todayAt(Date.parse('2025-04-25T15:59:59.999Z')), '2025-04-25')
assert.equal(q.todayAt(Date.parse('2025-04-25T16:00Z')), '2025-04-26')
assert.deepEqual(singles(full.first), old)
assert.deepEqual(singles(full.last), latest)
assert.deepEqual(
  full.changes.map(v => q.show(v)),
  ['-400000.00', '0.00', '0.00', ''],
)
assert.deepEqual(singles(compare(q.example().replaceAll('\n', '\r\n')).last), latest)
assert.deepEqual(
  singles(
    compare(
      q
        .example()
        .trim()
        .split('\n')
        .map(l => l.split(',').reverse().join(','))
        .join('\n'),
    ).last,
  ),
  latest,
)
for (const alias of ['归母净利润', '归属于母公司所有者的净利润'])
  assert.deepEqual(singles(compare(q.example().replace('归属于母公司股东的净利润', alias)).last), latest)

const printed = values => q.checkPrinted(extract(), full, '2025-04-26', values)
assert.equal(printed(latest).matched, 4)
assert.equal(printed(['', ...latest.slice(1)]).matched, 3)
assert.equal(printed(['0', ...latest.slice(1)]).compared, 4)
assert.equal(
  q.show(printed(['-100000.000000000001', ...latest.slice(1)]).cells[0].delta),
  '0.000000000001',
)
assert.equal(q.checkPrinted(extract(), full, '2025-04-25', latest).compared, 0)
for (const date of ['2025-04-27', '2024-12-30', '2025-02-29', ''])
  assert.throws(() => q.checkPrinted(extract(), full, date, latest))
for (const bad of ['3e3', '1,000', '+1', '-', '0.0000000000001', '<script>', ' 2'])
  assert.throws(() => printed([bad, ...latest.slice(1)]))

// Every nonempty subset, plus empty input. Use an independent oracle with literal yuan values.
const amounts = [300000, 900000, 700000, -100000, 500000, 300000, 800000]
const scale = 10n ** 12n
assert.throws(() => extract(make([])))
for (let mask = 1; mask < 128; mask++) {
  const kept = i => Boolean(mask & (1 << i))
  const d = compare(make(rows.filter((_, i) => kept(i)).reverse()))
  for (const [useNew, snapshot] of [
    [false, d.first],
    [true, d.last],
  ]) {
    const indices = [0, 1, 2, 3].map(i => (useNew && kept(i + 3) ? i + 3 : i < 3 && kept(i) ? i : -1))
    for (let i = 0; i < 4; i++) {
      const idx = indices[i],
        prior = indices[i - 1]
      const missing = idx < 0 || (i > 0 && (prior < 0 || (prior >= 3 && idx < 3)))
      const amount = missing ? null : BigInt(amounts[idx] - (i ? amounts[prior] : 0)) * scale
      assert.equal(snapshot.points[i].single, amount)
    }
  }
}

function* shuffle(items) {
  if (!items.length) yield []
  for (let i = 0; i < items.length; i++) {
    const rest = items.slice()
    const [part] = rest.splice(i, 1)
    for (const tail of shuffle(rest)) yield [part, ...tail]
  }
}
let count = 0
for (const order of shuffle(rows)) {
  const view = compare(make(order))
  assert.deepEqual(singles(view.first), old)
  assert.deepEqual(singles(view.last), latest)
  ++count
}
assert.equal(count, 5040)

// A later incomplete row or simultaneous disagreement never silently falls back.
const withExtra = extra => compare(make([...rows, extra])).last.points
assert.equal(withExtra(change(3, { 4: '亿元', 6: '-0.001' }))[0].lines.length, 2)
assert.equal(withExtra(change(3, { 4: '亿元', 6: '-0.001' }))[0].single, -100000n * scale)
for (const extra of [
  change(3, { 6: '-10.01' }),
  change(3, { 5: '-20' }),
  change(3, { 8: '元/股', 9: '0' }),
]) {
  const points = withExtra(extra)
  assert.match(points[0].reason, /同日/)
  assert.equal(points[0].amount, null)
  assert.equal(points[1].single, null)
  assert.notEqual(points[2].single, null)
}
const replaceOne = (idx, entry) => compare(make(rows.map((r, i) => (i === idx ? entry : r)))).last.points
const unbalanced = replaceOne(3, change(3, { 5: '1', 7: '11.001' }))
assert.match(unbalanced[0].reason, /不平/)
assert.equal(unbalanced[1].single, null)
assert.equal(replaceOne(3, change(3, { 5: '1', 7: '11' }))[0].single, -100000n * scale)
assert.equal(replaceOne(3, change(3, { 6: '', 5: '0' }))[0].single, null)
assert.equal(replaceOne(3, change(3, { 6: '0' }))[0].single, 0n)
assert.equal(replaceOne(3, change(3, { 6: '-0.000000000001' }))[0].single, -10000n)
assert.equal(
  q.show(replaceOne(3, change(3, { 4: '亿元', 6: '99999999999999999999.999999999999' }))[0].single),
  '9999999999999999999999999999.9999',
)
for (const range of [
  ['', '20250427'],
  ['20250426', '20250426'],
  ['20250426', '20250428'],
  ['20250427', '20250426'],
  ['20250229', '20250427'],
])
  assert.throws(() => q.compare(extract(), range[0], range[1], now))
for (const bad of [
  change(0, { 0: '600000.SH' }),
  change(0, { 0: '300003.BJ' }),
  change(0, { 1: '20230331' }),
  change(0, { 1: '20240330' }),
  change(0, { 2: '20240329' }),
  change(0, { 2: '20250427' }),
  change(0, { 3: '母公司累计' }),
  change(0, { 3: '合并单季' }),
  change(0, { 4: '股' }),
  change(0, { 4: '' }),
  change(0, { 6: '1e2' }),
  change(0, { 6: '=1+1' }),
  change(0, { 6: '999999999999999999999' }),
  change(0, { 6: '1.0000000000000' }),
  change(0, { 9: '0' }),
  change(0, { 8: '元' }),
  '"' + rows[0] + '"',
])
  assert.throws(() => extract(make([rows[1], bad])))
assert.throws(() => extract(q.example().replace('少数股东损益', '归母净利润')))
assert.throws(() => extract(q.example() + 'a'.repeat(q.cap)))
assert.equal(extract(make(Array(2000).fill(rows[0]))).records.length, 2000)
assert.throws(() => extract(make(Array(2001).fill(rows[0]))))
process.stdout.write(q.example())
