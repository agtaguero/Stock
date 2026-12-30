// Validate only fictional samples. Accept a calendar on stdin, return CSV for the application parser.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { audit } from '../../infrastructure/packaging/weekly/audit.mjs'
const ref = JSON.parse(readFileSync(0, 'utf8'))
const { daily, weekly } = audit.example()
assert.equal(
  weekly,
  readFileSync(
    new URL('../../docs/evidence/p17/examples/12-fictional-weekly.csv', import.meta.url),
    'utf8',
  ),
)
const check = (d = daily, w = weekly, now = Date.UTC(2026, 3, 30)) => audit.analyse(d, w, ref, now)
const fromDemo = mode => {
  const pair = audit.example(mode)
  return check(pair.daily, pair.weekly)
}
const [dhead, ...dr] = daily.trim().split('\n')
const [whead, ...wr] = weekly.trim().split('\n')
const table = (head, rows) => [head, ...rows, ''].join('\n')
const dtab = rows => table(dhead, rows),
  wtab = rows => table(whead, rows)
const rawWeek = weekly.replace(',freq', '').replaceAll(',week', '')
assert.equal(check(daily, rawWeek).weeks[1].weekly.tagged, false)
assert.throws(() => check(weekly, null), /不能当成日线/)
assert.throws(() => check(daily, weekly.replace(',week', ',day')), /freq/)
assert.throws(() => check(daily, weekly.replace(',week', ',')), /freq/)
assert.throws(() => check(daily, weekly.replace('freq', 'freq,freq')), /表头/)
const total = check()
assert(total.weeks.every(w => w.weekly.tagged))
assert.equal(total.code, '304999.SZ')
assert.equal(total.days, 10)
assert.deepEqual(
  total.weeks.map(w => w.status),
  ['incomplete', 'rounded', 'equal'],
)
assert.deepEqual(
  total.weeks.map(w => w.missing.length),
  [3, 0, 0],
)
const [, full, short] = total.weeks
assert.equal(full.days[2].lastClose, 1204n)
assert.equal(full.days[2].previous, 1190n)
assert.deepEqual(full.result, {
  open: 1200n,
  high: 1228n,
  low: 1176n,
  close: 1214n,
  volume: 107000000n,
  amount: 128530040000n,
})
assert.deepEqual(
  full.cells.map(c => c.status),
  [...Array(5).fill('equal'), 'rounded'],
)
assert.equal(full.cells[5].delta, 40000n)
assert.equal(full.weekly.step, 100000n)
assert.deepEqual(short.expected, ['20251229', '20251230', '20251231'])
assert.equal(short.last, '20251231')
const post = (v, a) =>
  table(
    dhead + ',ah_vol,ah_amount',
    dr.map(line => line + ',' + v + ',' + a),
  )
const withPost = check(post('2', '2.22')).weeks[1]
assert(withPost.days.every(r => r.afterHours))
assert.deepEqual(withPost.result, full.result)
assert(!check(post('0', '')).weeks[1].days.some(r => r.afterHours))
assert.throws(() => check(post('1', '-3')), /盘后/)
assert.throws(() => check(post('0.001', '1.5')), /换算/)
assert.equal(fromDemo('short').weeks.length, 1)
assert.equal(fromDemo('missing').weeks[1].result, null)
assert.equal(fromDemo('tie').weeks[1].status, 'tie')
assert.deepEqual(
  fromDemo('different').weeks[1].cells.map(c => c.delta),
  [0n, 0n, 0n, -1n, -1n, 40000n],
)
assert.equal(check(daily, null).weeks[2].status, 'noWeek')
assert.equal(check(dtab(dr.slice(-3)), weekly).weeks[1].days.length, 0)
assert.equal(check(daily, wtab(wr.slice(1))).weeks[0].weekly, null)
assert.equal(check(daily, wtab([wr[0], wr[2]])).weeks[1].status, 'noWeek')
assert.equal(check(daily, weekly.replace('1.285300e+06', '1285300.4')).weeks[1].status, 'equal')
assert.equal(check(daily, weekly.replace('1.285300e+06', '1285300.40001')).weeks[1].status, 'different')
assert.equal(
  check(daily, weekly.replace('1.285300e+06', '1.28530040000e+06')).weeks[1].status,
  'rounded',
)
assert.equal(
  check(daily, weekly.replace('1.285300e+06', '1.28530040001e+06')).weeks[1].status,
  'different',
)
const swap = t =>
  '\uFEFF' +
  t
    .trim()
    .split('\n')
    .map(row =>
      row
        .split(',')
        .reverse()
        .map(v => '"' + v + '"')
        .join(','),
    )
    .join('\r\n')
const reversed = check(swap(dtab(dr.toReversed())), swap(wtab(wr.toReversed())))
assert.deepEqual(
  reversed.weeks.map(w => w.result),
  total.weeks.map(w => w.result),
)
assert.equal(reversed.weeks[1].days[0].line, 9)
assert.equal(reversed.weeks[1].days[2].lastClose, 1204n)
assert.equal(check(daily.replace('20251219', '2025-12-19')).days, 10)
assert.equal(check(daily, weekly, Date.UTC(2025, 11, 31, 7)).days, 10)
assert.throws(() => check(daily, weekly, Date.UTC(2025, 11, 31, 6, 59, 59)), /收盘/)
assert.throws(() => check(daily.replace('20251218', '20041223')), /日历/)
assert.throws(() => check(daily.replace('20251219', '20251220')), /开市日/)
assert.throws(() => check(daily.replace('20251219', '20260101')), /开市日/)
assert.throws(() => check(daily.replace('20251222', '20250230')), /开市日/)
assert.throws(() => check(daily.replace('20251218', '2025-1218')), /日期/)
assert.throws(() => check(daily, weekly.replace('20251226', '20251225')), /最后/)
assert.throws(() => check(daily, weekly + wr[0]), /重复/)
assert.throws(() => check(daily + dr[0]), /重复/)
assert.throws(() => check(daily.replace('304999', '304998')), /证券/)
assert.throws(() => check(daily, weekly.replaceAll('304999', '304998')), /证券/)
assert.throws(() => check(daily.replace('304999.SZ', '304999.SH')), /后缀/)
assert.throws(() => check(table(dhead, Array(1001).fill(dr[0]))), /1,000/)
assert.throws(() => check('A'.repeat(audit.cap + 1)), /384/)
assert.throws(() => check(daily.replace(',high,', ',adjustflag,')), /表头/)
assert.throws(() => check(daily.replace(',high,', ',close,')), /表头/)
assert.throws(() => check(daily.replace('11.84', '="X"')), /引号/)
assert.throws(() => check(daily.replace('11.84', '1.5e+1')), /可选列/)
assert.throws(() => check(daily.replace('11.84', '0')), /前收/)
assert.throws(() => check(daily.replace('11.85', '0')), /价格/)
assert.throws(() => check(daily.replace('11.85', '11.851')), /换算/)
assert.throws(() => check(daily.replace('185000', '185000.001')), /换算/)
assert.throws(() => check(daily.replace('220150', '220150000')), /量价/)
assert.throws(() => check(daily.replace('220150', '0')), /零值/)
assert.throws(() => check(daily, weekly.replace('12.28', '12.01')), /价格/)
assert.throws(() => check(daily, weekly.replace('1.285300e+06', '1.285300e+99')), /范围/)
assert.throws(() => check(daily, weekly.replace('1.285300e+06', '1.28530e-06')), /科学计数/)
assert.throws(() => check(daily, weekly.replace('1.285300e+06', '1.2e+06')), /科学计数/)
assert.throws(() => check(daily, weekly.replace('1.285300e+06', '1.285300000001e+06')), /范围/)
assert.throws(() => check(daily, weekly.replace('1.285300e+06', '1285300.400001')), /换算/)
assert.throws(() => check(daily, weekly.replace('1070000', '107000000')), /量价/)
assert.throws(() => check(daily, weekly.replaceAll('304999.SZ', '<img>')), /代码/)
assert.throws(() => check(daily, weekly.replace('amount', 'amount,pre_close')), /列/)
assert.throws(() => check(daily, weekly.replace('amount', 'amount,extra')), /表头/)
assert.throws(() => audit.example('unknown'), /样例/)

for (let mask = 0; mask < 32; mask++) {
  const keep = dr.filter((_, i) => i < 2 || i > 6 || mask & (1 << (i - 2)))
  const middle = check(dtab(keep)).weeks[1]
  assert.equal(middle.result !== null, mask === 31)
  assert.equal(middle.cells.length, mask === 31 ? 6 : 0)
  assert.equal(middle.days.length + middle.missing.length, 5)
  if (!(mask & 2)) assert(!middle.days.some(d => d.lastClose))
}
for (let i = -600; i <= 600; i++) {
  const raw = String(285600000 + i)
  const amount = raw.slice(0, -3) + '.' + raw.slice(-3)
  const detail = check(daily.replace('285600.4', amount)).weeks[1].cells.at(-1)
  assert.equal(detail.status, Math.abs(i) < 500 ? 'rounded' : Math.abs(i) === 500 ? 'tie' : 'different')
  assert.equal(detail.delta, BigInt(i) * 100n)
}
process.stdout.write(daily)
