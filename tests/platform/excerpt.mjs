import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import {
  csv,
  parseRows,
  record,
  residual,
  selectColumn,
} from '../../infrastructure/packaging/excerpt/filing.mjs'
import { assemble } from '../../infrastructure/packaging/excerpt/make.mjs'

const stamp = '2026-04-29'
const source = [
  '五、净利润（净亏损以“－”号填列） 150.00 132.200001',
  '1. 归属于母公司股东的净利润 123.40 105.6',
  '2. 少数股东损益 26.60 26.6',
  '（一）基本每股收益 0.91 0.81',
  '（二）稀释每股收益 0.90 0.80',
].join('\n')
const table = parseRows(source)
const base = {
  code: '300001.sz',
  period: '2024-12-31',
  announced: '2025-04-29',
  scope: '合并累计',
  unit: '万元',
  eps: true,
}
const build = (mod = {}, which = 1, data = table) => record(data, which, { ...base, ...mod }, stamp)
const read = name =>
  readFileSync(new URL('../../docs/evidence/p16/examples/' + name, import.meta.url), 'utf8')
assert.equal(table.width, 2)
assert.equal(table.rows.length, 5)
assert.equal(residual(selectColumn(table, 0)), '0')
assert.equal(residual(selectColumn(table, 1)), '0.000001')
assert.throws(() => selectColumn(table, -1))
assert.throws(() => selectColumn(table, 2))
assert.throws(() => selectColumn(table, 0.5))
assert.throws(() => selectColumn(parseRows('净利润 0 —'), 1))
const output = csv([build()])
assert.equal(
  output,
  '\uFEFF' +
    read('disclosure-template.csv').trim() +
    '\r\n' +
    read('07-fictional-ten-thousands.csv').split('\n')[1] +
    '\r\n',
)
const large = '99999999999999999999.999999999999'
const one = parseRows('净利润\t' + large + '\r\n归母净利润\t-' + large + '\r\n少数股东损益\t0')
assert.equal(residual(selectColumn(one, 0)), '199999999999999999999.999999999998')
const both = parseRows(
  '净利润\t1,234.02\t−01\t－1，235.06\n归母净利润\t1,234.02\t0\t—\n少数股东损益\t0\t−1.000\t--',
)
assert.equal(both.width, 3)
assert.deepEqual(selectColumn(both, 2), ['-1235.06', '', '', '', ''])
assert.equal(residual(selectColumn(both, 2)), null)
assert.equal(residual(selectColumn(both, 1)), '0')
assert.deepEqual(build({ eps: false }, 0, both).slice(5), ['1234.02', '1234.02', '0', '', '', ''])
assert.deepEqual(build({ unit: '' }, 0, parseRows('基本每股收益（元/股） 0')).slice(4), [
  '',
  '',
  '',
  '',
  '元/股',
  '0',
  '',
])
assert.equal(build({ scope: '母公司累计' }, 0, parseRows('四、净利润 67'))[3], '母公司累计')
for (const bad of [
  '归母净利润 1\n归属于母公司股东的净利润 1',
  '净利润\t1\t\t3',
  '净利润\t1\t',
  '净利润 12 34\n少数股东损益 0',
  '净利润 1 2 3 4',
  '净利润（元/股） 12',
  '归母净利润',
  '净利润 1\n未确认 2',
  '净利润=2',
  '投资收益 123',
  '扣除非经常性损益后的净利润 3',
  '净利润 1\u0000',
  '净利润 2\n<script> 33',
  '净利润 1 2\n归母净利润 3',
  '上年同期归属于母公司股东的净利润 2',
  '少数股东损益\t＝1+1',
  '净利润 - 42',
  ' '.repeat(4096) + '净利润 1',
  '',
  '\n\n',
  '净利润\t(1.00)',
  '归母净利润（万元） 11',
  ...[
    '1.23.0',
    '2e4',
    '1,20',
    '12,,345',
    '12345,678',
    '1,123.4,567',
    '23%',
    '--03',
    '0.0000000000001',
    '1' + large,
    'NaN',
    '-Infinity',
    '=1+2',
    '+4',
    '@X',
    '1.',
    '12元',
    '3；',
  ].map(n => '净利润 ' + n),
])
  assert.throws(() => parseRows(bad), bad)
for (const bad of [
  { unit: '' },
  { unit: '美元' },
  { scope: '母公司累计' },
  { scope: '合并单季' },
  { eps: false },
  { code: '123456.SH' },
  { code: '600000.SZ' },
  { code: '=123.SZ' },
  { code: '300001.SZ,1' },
  { code: '000001' },
  { period: '2024-02-29' },
  { announced: '2024-04-29' },
  { period: '2024-09-31' },
  { announced: '2025-02-29' },
  { announced: '2026-04-30' },
  { period: '0000-03-31' },
  { code: '830001.BJ', announced: '2025-10-09' },
])
  assert.throws(() => build(bad))
assert.equal(build({ code: '830001.BJ', announced: '2025-10-08' })[0], '830001.BJ')
assert.equal(build({ code: '920001.BJ', announced: '2025-10-09' })[0], '920001.BJ')
assert.equal(build({ code: '688001.SH', announced: stamp })[0], '688001.SH')
assert.throws(() => csv([]))
assert.throws(() => csv(Array(2001).fill(build())))
const page = assemble()
assert.equal(assemble(), page)
assert.equal(page.match(/<script/g)?.length, 1)
assert.equal(page.includes('__SCRIPT__'), false)
assert.equal(page.includes('__HASH__'), false)
assert.ok(
  !/https?:|localStorage|sessionStorage|indexedDB|navigator\.clipboard|innerHTML|eval\(|fetch\(/.test(
    page,
  ),
)
assert.match(page, /connect-src 'none'/)
const js = page.match(/<script type="module">([\s\S]*?)<\/script>/)[1]
assert.ok(page.includes("script-src 'sha256-" + createHash('sha256').update(js).digest('base64') + "'"))
process.stdout.write(
  csv([build(), build({}, 0, both), build({ unit: '' }, 0, parseRows('基本每股收益 0'))]),
)
