// End-to-end arithmetic and selected-window extraction using fictional, distributable inputs.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { audit } from '../../infrastructure/packaging/cash/audit.mjs'

const { calendar, boundaries } = JSON.parse(readFileSync(0, 'utf8'))
const now = Date.parse('2025-12-31T15:00:00+08:00')
const demo = {
  code: '300001.SZ',
  notice: '2025-12-24',
  record: '2025-12-29',
  ex: '2025-12-30',
  mode: 'standard',
  ten: '1.00',
  confirmed: true,
}
const ts = readFileSync(
  new URL('../../docs/evidence/p17/examples/08-fictional-reference.csv', import.meta.url),
  'utf8',
)
const bs = readFileSync(
  new URL('../../docs/evidence/p17/examples/09-fictional-crosscheck.csv', import.meta.url),
  'utf8',
)
const read = (source, input = {}) => audit.extract(source, { ...demo, ...input }, calendar, now)
const first = read(ts)
const get = (changes = {}, clock = now) =>
  audit.reconcile({ ...demo, ...first, ...changes }, calendar, clock)
const base = get()
assert.equal(base.byClose, '+0.83%')
assert.equal(base.byFile, '+1.68%')
assert.equal(base.raw, '-0.10')
assert.equal(base.delta, '0.00')
assert.equal(base.exact, '11.90')
assert.equal(base.same, true)
assert.deepEqual(get(read(bs)), base)
assert.deepEqual(get(read('\uFEFF' + ts.replaceAll('\n', '\r\n'))), base)
assert.deepEqual(
  get(
    read(
      ts
        .trim()
        .split('\n')
        .map(row =>
          row
            .split(',')
            .map(v => '"' + v + '"')
            .join(','),
        )
        .join('\n'),
    ),
  ),
  base,
)
const special = get({ mode: 'specified', stated: '0.0943127', ten: '300' })
assert.equal(special.exact, '11.9056873')
assert.equal(special.same, false)
assert.equal(special.delta, '-0.01')
assert.equal(special.rounded, '11.91')
assert.equal(get({ ten: '1.35' }).tie, true)
assert.equal(get({ ten: '1.35' }).rounded, '11.87')
assert.equal(get({ ten: '1.350000000001' }).rounded, '11.86')
assert.equal(get({ ten: '1.349999999999' }).rounded, '11.87')
assert.equal(get({ ten: '0.000000000001' }).per, '0.0000000000001')
assert.equal(get({ ten: '1.00', end: '11.80' }).byFile, '-0.84%')
assert.equal(get({ ten: '1.00', end: '11.90' }).byFile, '0.00%')
for (const test of boundaries) {
  const value = get(test.input)
  for (const [key, expected] of Object.entries(test.output)) assert.equal(value[key], expected)
}
assert.equal(get({ record: '2025-12-26', ex: '2025-12-29' }).same, true)
assert.equal(get({ notice: '2025-09-24', record: '2025-09-30', ex: '2025-10-09' }).same, true)
assert.throws(() => get({}, Date.parse('2025-12-30T14:59:59+08:00')), /收盘/)
assert.equal(get({}, Date.parse('2025-12-30T15:00:00+08:00')).same, true)
for (const changes of [
  { mode: 'other' },
  { mode: '' },
  { mode: 'specified', ten: '1.0', stated: '' },
  { confirmed: false },
  { confirmed: 'true' },
  { ten: '0' },
  { ten: '1.0000000000001' },
  { ten: '120' },
  { ten: '119.99' },
  { ref: '0' },
  { old: '12.001' },
  { old: '1e1' },
  { end: '=3' },
  { ten: '1,000' },
  { end: '1.2元' },
  { code: '300001.SH' },
  { code: '12345.SZ' },
  { code: '600001.SZ' },
  { code: '000000.SZ' },
  { notice: '2025-12-30' },
  { notice: '2025-11-31' },
  { record: '2025-12-28' },
  { record: '2025-12-26' },
  { ex: '2025-12-29' },
  { record: '2000-01-04', ex: '2000-01-05', notice: '1999-12-31' },
])
  assert.throws(() => get(changes))
for (const bad of [
  ts.replace('20251230', '20251229'),
  ts.replace('20251230', '20251226'),
  ts.replace('pre_close', 'close'),
  ts.replace('11.90', ''),
  ts.replace('11.90', '=9'),
  ts.replace('300001.SZ', '000001.SZ'),
  ts.replace('20251229', '20251228'),
  ts.replace('1,1.20', '0,1.20'),
  ts.replace('1,1.20', '0.001,1.20'),
  bs.replace('100,1200.00,3', '100,1200.00,2'),
  bs.replace('3,1,1.680672', '3,0,1.680672'),
  bs.replace('sz.300001', '300001.SZ'),
  bs.replace('11.90', '11.901'),
  ts.replace('ts_code', '"ts_code'),
  ts.replace('11.90', '11.90,'),
  ts + 'a'.repeat(audit.limit),
  ts.trim().split('\n').slice(0, 2).join('\n'),
])
  assert.throws(() => read(bad))
assert.throws(() => read(ts, { code: '000001.SZ' }), /同代码/)
assert.throws(() => read(ts, { record: '2025-12-30', ex: '2025-12-31' }), /前收/)
console.log(JSON.stringify({ base, special, boundaries: boundaries.length }))
