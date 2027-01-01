import { afterEach, expect, it, vi } from 'vitest'
import {
  cumulativeFactor,
  type SessionFactorTable,
  type SessionTable,
  type SessionStock,
} from '@stock/contracts'
import { readMarketFactors } from '../../apps/desktop/main/marketFactors'
import { QuoteReader } from '../../apps/desktop/main/quotes'
import { directions } from '../../apps/desktop/renderer/quotes/sessionShift'
import { selectRows, tableRows } from '../../apps/desktop/renderer/quotes/sessionRows'
import {
  factorCounts,
  factorLabel,
  factorLine,
  origins,
  ratios,
  verifiedFactors,
  verifyPair,
} from '../../apps/desktop/renderer/quotes/sessionFactors'

const day = '2026-12-31',
  prev = '2026-12-30'
const now = Date.parse('2026-12-31T16:00:00Z')
const header = 'symbol,trade_date,adj_factor'
const first = '600002.SH,20261231,2.000500000001'
const other = '000001.SZ,20261231,1'
const basic = [header, first, other].join('\n')
const parse = (
  v: unknown,
  received = now + 1,
  checked = now + 2,
  signal = new AbortController().signal,
) => readMarketFactors(v, day, received, { requestedAt: now, clock: () => checked }, signal)
afterEach(() => vi.useRealTimers())

it('限定日期、代码范围和列，坏因子与范围外分开，保留末位', async () => {
  const csv = [
    header,
    first,
    other,
    '920001.BJ,20261231,1',
    '000001.SH,20261231,2',
    '600003.SH,20261231,',
    '600004.SH,20261231,-2',
    '000003.SZ,20261231,1.0000000000001',
    '300004.SZ,20261231,0.000',
  ].join('\r\n')
  const v = await parse('\ufeff' + csv + '\r\n')
  expect(v).toEqual({
    ok: true,
    table: {
      source: 'moneytree',
      date: day,
      requestedAt: now,
      receivedAt: now + 1,
      checkedAt: now + 2,
      total: 8,
      outside: 2,
      badFactor: 4,
      entries: [
        { symbol: '600002.SH', factor: '2.000500000001' },
        { symbol: '000001.SZ', factor: '1' },
      ],
    },
  })
  for (const s of [
    1,
    null,
    '0',
    '0.000',
    '-1',
    '+1',
    '1e2',
    '1.',
    '001.00 ',
    '11111111111',
    '1.0000000000001',
  ])
    expect(cumulativeFactor(s)).toBe(false)
  expect(cumulativeFactor('0000000000.000000000001')).toBe(true)
})

it('拒收跨日、重号、行列错位和整表超限，失败不含外来文本', async () => {
  for (const v of [
    null,
    '',
    basic.replace('adj_factor', 'price'),
    basic.replace('1231', '1230'),
    basic + '\n' + first,
    basic + '\n600002.SH,20261231,',
    basic + '\n' + other.replace('000001', '000002') + ',',
    basic + '\n\n',
    basic.replace('000001.SZ', '000001'),
    basic.replace('600002', '9000021'),
    basic.replace('.SH', '"SH'),
    basic + '\nprivate-string',
    basic.replace('2.000500000001', '1'.repeat(33)),
    ' '.repeat(2 * 1024 * 1024 + 1),
    header + '\n' + (other + '\n').repeat(20001),
  ])
    expect(await parse(v)).toEqual({ ok: false, issue: 'format' })
  for (const v of [header, header + '\n920001.BJ,20261231,1', header + '\n600001.SH,20261231,0'])
    expect(await parse(v)).toEqual({ ok: false, issue: 'empty' })
  expect(await parse(basic, now - 1)).toEqual({ ok: false, issue: 'clock' })
  expect(await parse(basic, now + 2, now + 1)).toEqual({ ok: false, issue: 'clock' })
  const stop = new AbortController()
  const request = parse(
    [header, ...Array.from({ length: 700 }, (_, i) => first.replace('600002', String(600000 + i)))].join(
      '\n',
    ),
    now,
    now,
    stop.signal,
  )
  stop.abort()
  expect(await request).toEqual({ ok: false, issue: 'cancelled' })
})

it('只按日期手查，不发送任何代码，与原价合用限额', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now)
  const path = '/adj_factor/date/20261231.csv'
  const sign = 'https://money-tree.eyunzhu.com' + path + '?response=json'
  const url = 'https://money-tree-data.eyunzhu.com' + path + '?sample=fiction'
  const temporary = (link: string) =>
    new Response(
      JSON.stringify({ code: 0, data: { url: link, expires_at: now / 1000 + 30, expires_in: 30 } }),
    )
  const request = vi.fn(async (input: string, init: RequestInit) => {
    expect(init).toMatchObject({
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      method: 'GET',
    })
    return input === sign ? temporary(url) : new Response(basic)
  })
  const reader = new QuoteReader(request)
  for (const v of ['20261231', day + '?', { date: day }, '2027-01-01', null, '2026-12-27', '2027-01-04'])
    expect(await reader.marketFactors(v)).toMatchObject({ ok: false, issue: 'symbol' })
  expect(request).not.toHaveBeenCalled()
  for (let n = 0; n < 5; n++) {
    const r = await reader.marketFactors(day)
    expect(r.ok).toBe(true)
    expect(JSON.stringify(r)).not.toMatch(/fiction|https|20261231|600002.SH,/)
  }
  expect(request.mock.calls.map(a => a[0])).toEqual(Array(5).fill([sign, url]).flat())
  expect(await reader.marketTable(day)).toMatchObject({ ok: false, issue: 'limit' })
  for (const bad of [url.replace('31.csv', '30.csv'), url.replace('adj_factor', 'daily_kline')]) {
    const mock = vi.fn(async () => temporary(bad))
    expect((await new QuoteReader(mock).marketFactors(day)).ok).toBe(false)
    expect(mock).toHaveBeenCalledTimes(1)
  }
})

function stock(n: number, closeFen: number, priorFen: number | null = closeFen): SessionStock {
  return {
    symbol: n % 2 === 0 ? String(600000 + n) + '.SH' : String(n).padStart(6, '0') + '.SZ',
    openFen: closeFen,
    highFen: closeFen,
    lowFen: closeFen,
    closeFen,
    priorFen,
    shares: 100,
    amountFen: 100 * closeFen,
  }
}
function base(date: string, k: number, total: number) {
  return {
    source: 'moneytree' as const,
    date,
    requestedAt: now + 3 * k,
    receivedAt: now + 3 * k + 1,
    checkedAt: now + 3 * k + 2,
    total,
    outside: 0,
  }
}
function prices(date: string, k: number, entries: SessionStock[]): SessionTable {
  return { ...base(date, k, entries.length), badPrice: 0, badActivity: 0, entries }
}
function factors(date: string, k: number, values: (string | null)[]): SessionFactorTable {
  const entries = values.flatMap((factor, i) => (factor ? [{ symbol: stock(i, 1).symbol, factor }] : []))
  return { ...base(date, k, entries.length), badFactor: 0, entries }
}
const a = prices(
  prev,
  1,
  Array.from({ length: 9 }, (_, i) => stock(i, 1001)),
)
const b = prices(day, 0, [
  ...Array.from({ length: 8 }, (_, i) => stock(i, 700, [501, 500, 1001, 1001, null, 500, 500, 500][i])),
  stock(9, 200),
])
const one = factors(prev, 3, ['1', '1', '1', '1.00', '1', null, '1', null, '1', '1'])
const two = factors(day, 2, ['2', '2', '1.000000000001', '1', '1', '1', null, null, '1', '1'])

it('禁止换日、非相邻表、时钟倒退、重复或缺少明细时继续配对', () => {
  for (const patch of [
    { date: prev },
    { requestedAt: now + 4 },
    { receivedAt: now },
    { checkedAt: now },
    { outside: -1 },
    { total: 0 },
    { badFactor: 1 },
    { entries: [] },
    { entries: [...two.entries, two.entries[0]], total: two.total + 1 },
  ]) {
    const changed = { ...two, ...patch }
    expect(verifiedFactors(changed, day, a.checkedAt)).toBe(false)
    expect(verifyPair(a, b, changed, one)).toBeNull()
  }
  expect(verifyPair({ ...a, date: '2026-12-29' }, b, two, one)).toBeNull()
  expect(verifyPair(a, b, one, two)).toBeNull()
  expect(verifyPair(a, b, two, { ...one, requestedAt: two.receivedAt })).toBeNull()
  expect(verifyPair(a, b, two, factors(prev, 3, ['0']))).toBeNull()
  expect(() => factorLine(a.entries[0], b.entries[1], '1', '1')).toThrow()
})
it('按共同代码交叉分类，范围外和单日的因子不补入，过滤与排序不改变原始记录', () => {
  const raw = JSON.stringify([a, b, two, one])
  const pairs = verifyPair(a, b, two, one)!
  expect(pairs.size).toBe(8)
  const rows = [a, b].map(t => tableRows(t, {}, ['600000.SH']))
  const shift = directions(rows[0], rows[1])!
  const counts = factorCounts(shift, pairs)!
  const matrix = origins.map(m => ratios.map(r => counts.select(`${m}-${r}`).length))
  expect(matrix).toEqual([
    [1, 1, 0, 0],
    [0, 1, 1, 3],
    [0, 0, 0, 1],
  ])
  expect(counts.select('changedFactor')).toHaveLength(3)
  expect(counts.select('redirected')).toHaveLength(5)
  expect(counts.select('noBefore')).toHaveLength(1)
  expect(counts.select('noDay')).toHaveLength(1)
  expect(counts.select('neither')).toHaveLength(1)
  expect(counts.select('both')).toHaveLength(5)
  expect(counts.select('all')).toHaveLength(8)
  expect(factorLabel('changed-rounds')).toBe('参考异于前收 · 取整后相同')
  expect(factorLabel('noDay')).toBe('仅缺当日')
  expect(factorCounts(shift, new Map())).toBeNull()
  for (const m of ['SH', 'SZ', 'pinned', 'all'] as const) {
    const [x, y] = rows.map(r => selectRows(r, m, '', 'gains'))
    const report = factorCounts(directions(x, y)!, pairs)!
    expect(report.select('all').map(r => r.entry.symbol)).toEqual(
      y.filter(r => x.some(v => v.entry.symbol === r.entry.symbol)).map(r => r.entry.symbol),
    )
  }
  expect(JSON.stringify([a, b, two, one])).toBe(raw)
})

it('极小、极大、半分边界与缺项保持待核，按除法余数另验 24,576 次', () => {
  expect(factorLine(stock(0, 1), stock(0, 1), '0.000000000001', '9')).toMatchObject({
    ratio: 'missing',
    adjusted: null,
  })
  expect(factorLine(stock(0, 1), stock(0, 1), '9999999999', '0.000000000001')).toMatchObject({
    ratio: 'missing',
    adjusted: null,
  })
  expect(factorLine(stock(0, 1001), stock(0, 501), '1', '2')).toMatchObject({
    ratio: 'rounds',
    adjusted: 501,
  })
  expect(factorLine(stock(0, 1001), stock(0, 501), '0.999999999999', '2')).toMatchObject({
    ratio: 'apart',
    adjusted: 500,
  })
  expect(factorLine(stock(0, 1001), stock(0, 501, null), '1', '2')).toMatchObject({
    ratio: 'missing',
    adjusted: 501,
  })
  const counts = [0, 0, 0, 0]
  for (let i = 1; i <= 24576; i++) {
    const den = 7 + (i % 649),
      num = 1 + ((239 * i) % 731),
      close = 10000 + i
    const q = Math.floor((close * num) / den),
      rem = (close * num) % den
    const rounded = q + (rem * 2 >= den ? 1 : 0)
    const prior = i % 7 === 0 ? null : i % 5 === 0 ? rounded + 1 : rounded
    const v = factorLine(stock(0, close), stock(0, 100, prior), String(num), String(den))
    const expected = prior === null ? 'missing' : prior !== rounded ? 'apart' : rem ? 'rounds' : 'same'
    if (v.ratio !== expected || v.adjusted !== rounded || v.changed !== (num !== den))
      throw Error('mismatch ' + i)
    counts[ratios.indexOf(expected)]++
  }
  expect(counts.every(n => n > 0)).toBe(true)
})
