// Cross-check an exported day, permutations and incomplete minute files without opening a service.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { audit } from '../../infrastructure/packaging/minutes/audit.mjs'
const ref = JSON.parse(readFileSync(0, 'utf8'))
const now = Date.UTC(2026, 11, 30)
const test = (m, d = null, when = now) => audit.analyse(m, d, ref, when)
const { minutes, daily } = audit.example(ref)
const [header, ...rows] = minutes.trimEnd().split('\n')
const [head, body] = daily.trimEnd().split('\n')
const join = (a, tag = header) => [tag, ...a, ''].join('\r\n')
const zero = t => rows.find(r => r.includes(' ' + t + ':00,'))
const omit = t => join(rows.filter(r => !r.includes(' ' + t + ':00,')))
const quote = s =>
  s
    .split(',')
    .map(v => '"' + v + '"')
    .join(',')
const align = test(minutes, daily)
assert.equal(align.records.length, 241)
assert.equal(align.expected, 238)
assert.equal(align.slots.length, 241)
assert.equal(align.slots[1].start, '09:30')
assert.equal(align.slots.at(-1).start, '14:57')
assert.equal(align.slots[120].time, '11:30')
assert.equal(align.slots[121].time, '13:01')
assert.deepEqual(
  align.optional.map(b => b.time),
  ['09:30', '14:58', '14:59'],
)
assert.deepEqual(
  align.zeros.map(b => b.time),
  ['14:58', '14:59'],
)
assert.equal(align.blocks.length, 0)
assert.deepEqual(
  align.variants.map(v => v.diffs),
  [[], ['open', 'volume', 'amount']],
)
const [a, b] = align.variants.map(v => v.result)
assert.equal(b.volume - a.volume, 500n)
assert.equal(b.amount - a.amount, 600000n)
assert.deepEqual(a, {
  open: 1195n,
  high: 1213n,
  low: 1194n,
  close: 1210n,
  volume: 118000n,
  amount: 142068200n,
})
assert.deepEqual(test(join(rows.toReversed()), daily).variants, align.variants)
assert.deepEqual(
  test('\ufeff' + join(rows.map(quote), quote(header)), join([quote(body)], quote(head))).variants,
  align.variants,
)
assert.deepEqual(test(minutes, daily.replace('20251226', '2025-12-26')).variants, align.variants)
const swapped = s => s.split(',').toReversed().join(',')
assert.deepEqual(
  test(join(rows.map(swapped), swapped(header)), join([swapped(body)], swapped(head))).variants,
  align.variants,
)
assert.deepEqual(
  test(minutes, join([body + ',,-1.2,-0.8,12,9'], head + ',pre_close,change,pct_chg,ah_vol,ah_amount'))
    .variants,
  align.variants,
)
assert.deepEqual(test(omit('09:30'), daily).variants, [align.variants[0]])
assert.deepEqual(test(omit('14:59'), daily).variants, align.variants)
assert.equal(test(minutes).variants[0].diffs, null)
const lost = test(omit('10:32'), daily)
assert.deepEqual(lost.missing, ['10:32'])
assert.equal(lost.variants.length, 0)
assert.equal(lost.slots.find(x => x.time === '10:32').bar, null)
const ending = test(omit('15:00'))
assert.deepEqual(ending.missing, ['15:00'])
assert.equal(ending.variants.length, 0)
const fakeZero = zero('14:58').replace('14:58', '10:32')
const altered = test(minutes.replace(zero('10:32'), fakeZero), daily)
assert.equal(altered.zeros.length, 3)
assert.equal(altered.missing.length, 0)
assert.equal(altered.variants.length, 2)
const missing = test(join([zero('14:58'), zero('14:59'), zero('09:30')]))
assert.equal(missing.variants.length, 0)
assert.equal(missing.missing.length, 238)
for (const kind of ['unit', 'auction', 'gap']) {
  const pair = audit.example(ref, kind)
  const r = test(pair.minutes, pair.daily)
  assert.equal(r.blocks.length, 1)
  assert.equal(r.variants.length, 0)
  assert.equal(r.outside.length, Number(kind === 'unit'))
}
// Exercise exact share and fen arithmetic. A fractional hand is valid in the
// daily table only if it maps to a whole number of shares.
const one = '304999.SZ,2025-12-26 09:31:00,2.01,2.01,2.01,2.01,1001.0,2012.01'
const oneDay = '304999.SZ,20251226,2.01,2.01,2.01,2.01,10.01,2.01201'
const tiny = test(join([one]), join([oneDay], head))
assert.equal(tiny.records[0].volume, 1001n)
assert.equal(tiny.daily.volume, 1001n)
assert.equal(tiny.daily.amount, 201201n)
assert.equal(tiny.daily.amount, tiny.records[0].amount)
assert.equal(tiny.variants.length, 0)
const bads = [
  [minutes.replace('14:57:00', '12:45:00'), /午休/],
  [minutes.replace('15:00:00', '14:59:59'), /trade_time/],
  [minutes.replace('15:00:00', '15:01:00'), /时刻/],
  [minutes.replace('15:00:00', '14:59:00'), /重复/],
  [minutes.replace('trade_time', 'trade_date'), /表头/],
  [minutes.replace('amount', 'vol'), /表头/],
  [minutes.replace('304999.SZ', '000001.SH'), /代码/],
  [minutes.replace('304999.SZ', '600000.SH'), /拆分/],
  [minutes.replace('2025-12-26', '2025-12-25'), /拆分/],
  [minutes.replaceAll('2025-12-26', '2025-12-28'), /交易日/],
  [minutes.replaceAll('2025-12-26', '2025-10-01'), /交易日/],
  [minutes.replaceAll('2025-12-26', '2025-02-29'), /交易日/],
  [minutes.replaceAll('2025-12-26', '2020-01-31'), /交易日/],
  [minutes.replaceAll('304999.SZ', '430001.BJ'), /代码/],
  [join([one, one]), /重复/],
  [join([one.replace('1001.0', '1e3')]), /普通/],
  [join([one.replace('1001.0', '1001.01')]), /精确/],
  [join([one.replace('2012.01', '2012.012')]), /精确/],
  [join([one.replace('2.01,', '3.01,')]), /价格/],
  [join([one.replace('1001.0', '0')]), /零值/],
  [join([one.replace('1001.0', '9007199254740992')]), /超出/],
  [join([one.replace('2012.01', '=1+1')]), /公式/],
  [join([one.replace('2012.01', '"<svg>"')]), /普通/],
  [join([one.replace('2012.01', '"2012.01')]), /引号/],
  [join([one + ',1']), /列数/],
  [minutes + '\n', /为空/],
  ['X'.repeat(audit.cap + 1), /384/],
  [join(Array(513).fill(one)), /512/],
]
for (const [value, pattern] of bads) assert.throws(() => test(value), pattern)
for (const [value, pattern] of [
  [daily.replace('304999.SZ', '600000.SH'), /证券不同/],
  [daily.replace('20251226', '20251225'), /日期不同/],
  [daily.replace('amount', 'AMOUNT'), /表头/],
  [daily + body, /一条/],
  [join([oneDay.replace('10.01', '10.011')], head), /精确/],
  [join([oneDay.replace('10.01', '1001')], head), /量价/],
  [join([oneDay + ',=2'], head + ',change'), /可选/],
])
  assert.throws(() => test(minutes, value), pattern)
assert.throws(() => test(minutes, null, Date.UTC(2025, 11, 26, 6, 59)), /晚于/)
assert.throws(() => test(join([one]), daily, Date.UTC(2025, 11, 26, 6, 59)), /尚未收盘/)
assert.deepEqual(test(minutes, daily, Date.UTC(2025, 11, 26, 7)).variants, align.variants)
process.stdout.write(daily)
