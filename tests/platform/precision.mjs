// Only made-up records. Neither prices nor matches help align rows.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { audit } from '../../infrastructure/packaging/precision/audit.mjs'

const calendar = JSON.parse(readFileSync(0, 'utf8'))
const now = Date.UTC(2026, 0, 5)
const { a, b } = audit.example()
for (const [k, value] of [
  ['14-fictional-display-a', a],
  ['15-fictional-display-b', b],
]) {
  const path = new URL('../../docs/evidence/p17/examples/' + k + '.csv', import.meta.url)
  assert.equal(readFileSync(path, 'utf8'), value)
}
const analyse = (x = a, y = b, t = now) => audit.analyse(x, y, calendar, t)
const demo = mode => {
  const inputs = audit.example(mode)
  return analyse(inputs.a, inputs.b)
}
const { rows, summary } = analyse()
assert.deepEqual(summary, {
  total: 4,
  paired: 4,
  compatible: 2,
  close: 4,
  pct: 4,
  amount: 3,
  zeroAmount: 1,
  unknown: 2,
  onlyShares: 1,
  onlyLots: 1,
  sameVolume: 2,
})
assert.equal(rows[0].A[0].line, 2)
assert.equal(rows[0].B[0].line, 5)
assert.equal(rows[0].cells.volume, 'onlyLots')
assert.equal(rows[0].B[0].raw.vol_10k, '32.00')
assert.equal(rows[0].B[0].unit, 'unknown')
assert.equal(rows[1].cells.volume, 'onlyShares')
assert.equal(rows[1].status, 'check')
assert.equal(rows[2].cells.volume, 'overlap')
assert.equal(rows[2].lots, 'overlap')
assert.equal(rows[2].shares, 'different')
assert.equal(rows[2].status, 'compatible')
assert.equal(rows[2].cells.pct, 'overlap')
assert.deepEqual(
  demo('gaps').rows.map(r => r.status),
  ['unpaired', 'duplicate', 'unpaired', 'check', 'compatible'],
)
const edge = demo('edge').rows
assert.equal(edge[0].cells.pct, 'edge')
assert.equal(edge[0].cells.volume, 'edge')
assert.equal(edge[1].cells.volume, 'different') // declared shares cannot be silently converted to lots
assert.equal(edge[1].lots, 'overlap')
assert.equal(edge[2].cells.close, 'different')
assert.equal(edge[3].cells.amount, 'different')
assert.equal(analyse(a.replace('3200.1,shares', '32.001,lots'), b).rows[0].cells.volume, 'onlyLots')
assert.equal(analyse(a, b.replace('32.00,unknown', '60.00,unknown')).rows[0].cells.volume, 'different')
assert.equal(analyse(a.replace(',3.84', ',0'), b).rows[0].cells.amount, 'zero')
assert.equal(analyse(a.replace(',3.84', ','), b).rows[0].cells.amount, 'missing')
assert.equal(analyse(a.replace('+0.84', ''), b).rows[0].cells.pct, 'missing')
assert.equal(analyse(a, b.replace('32.00,unknown', ',unknown')).rows[0].cells.volume, 'missing')
assert.equal(analyse(a, b.replace('32.00,unknown', '0,unknown')).rows[0].cells.volume, 'zero')
assert.equal(analyse(a, b.replace('32.00,unknown', '0,unknown')).rows[0].status, 'check')
assert.equal(
  analyse(a.replace('+0.84', '-0.84'), b.replace('0.840', '-0.844')).rows[0].cells.pct,
  'overlap',
)
assert.equal(analyse(a, b.replace('0.840', '0.846')).rows[0].cells.pct, 'different')
assert.equal(analyse(a, b.replace('0.840', '0.845')).rows[0].cells.pct, 'overlap')
assert.equal(analyse(a, b.replace('0.840', '0.8450')).rows[0].cells.pct, 'overlap')
assert.equal(
  analyse(a.replace('3200.1', '3200.0'), b.replace('32.00,unknown', '3200.04,shares')).rows[0].cells
    .volume,
  'overlap',
)
assert.equal(
  analyse(a.replace('3200.1', '3200.00'), b.replace('32.00,unknown', '3200.04,shares')).rows[0].cells
    .volume,
  'different',
)
assert.equal(
  analyse(a, b.replace('0.00\n', '990000000000.0000000001\n')).rows[0].cells.amount,
  'different',
)
assert.deepEqual(
  analyse('\uFEFF' + a.replaceAll('\n', '\r\n'), b.trim().replaceAll('304999.SZ', '"304999.sz"'))
    .summary,
  summary,
)
const reverse = text =>
  text
    .trim()
    .split('\n')
    .map(l => l.split(',').reverse().join(','))
    .join('\n')
assert.deepEqual(analyse(reverse(a), reverse(b)).summary, summary)
assert.equal(analyse(a, b.replaceAll('304999', '304998')).summary.paired, 0)
assert.equal(analyse(a, b + b.split('\n')[1]).rows.at(-1).status, 'duplicate')
assert.equal(analyse(a, b, Date.UTC(2025, 11, 25, 16)).summary.paired, 4)
assert.throws(() => analyse(a, b, Date.UTC(2025, 11, 25, 15, 59, 59)), /早于今天/)
for (const [part, replacement] of [
  ['304999.SZ', '000001.SH'],
  ['304999.SZ', '600000.SZ'],
  ['2025-12-22', '2025-12-21'],
  ['2025-12-22', '2025-10-01'],
  ['2025-12-22', '2025-12-32'],
  ['2025-12-22', '20251222'],
  ['12.00', '12.001'],
  ['12.00', '0.000'],
  ['+0.84', '1e-1'],
  ['+0.84', '-1.23456'],
  ['+0.84', '=<img>'],
  ['+0.84', '1%'],
  ['3200.1', '+20'],
  ['3200.1', '3,200.1'],
  ['3200.1', '-2'],
  ['3200.1', '0.00001'],
  ['shares', 'unknown'],
  ['shares', 'wan'],
  ['3.84', '10.00000000001'],
  ['3.84', '¥'],
  ['vol_10k', 'vol_unit'],
  ['vol_10k', 'vol'],
  ['304999.SZ', '"304999.SZ'],
  ['304999.SZ', ''.padEnd(1100, '0')],
])
  assert.throws(() => analyse(a.replace(part, replacement), b), Error, part + ' ' + replacement)
assert.throws(() => analyse(a, b.replace('unknown', 'shares?')), /B 第/)
assert.throws(() => analyse(a, ''), /384/)
assert.throws(() => analyse(a, 'x'.repeat(audit.cap + 1)), /384/)
const [h, r] = a.split('\n')
const repeated = n => h + '\n' + (r + '\n').repeat(n)
assert.throws(() => analyse(repeated(1001), b), /1,000/)
assert.equal(analyse(repeated(1000), b).rows[0].status, 'duplicate')
// Independent enumeration of legal integer shares/fen with exact, unequal steps.
// Include the two adjacent 1-share values for which the sole common edge is half a share.
let checks = 0
for (const d1 of [1, 10, 100])
  for (const d2 of [1, 10, 100]) {
    for (let u = 1; u <= 12; u++)
      for (let v = 1; v <= 12; v++) {
        const x = u * d1,
          y = v * d2
        let expected = 'different'
        for (let n = 1; n <= Math.max(x, y) + 100; n++) {
          const da = 2 * Math.abs(n - x),
            db = 2 * Math.abs(n - y)
          if (da < d1 && db < d2) {
            expected = 'overlap'
            break
          }
          if (da <= d1 && db <= d2) expected = 'edge'
        }
        const p = { value: BigInt(x), step: BigInt(d1) },
          q = { value: BigInt(y), step: BigInt(d2) }
        assert.equal(audit.intersect(p, q), expected)
        assert.equal(audit.intersect(q, p), expected)
        checks++
      }
  }
assert.equal(checks, 1296)
console.log('ok')
