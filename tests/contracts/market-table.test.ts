import { afterEach, expect, it, vi } from 'vitest'
import { tableDate } from '@stock/contracts'
import { QuoteReader } from '../../apps/desktop/main/quotes'
import { readMarketTable } from '../../apps/desktop/main/marketTable'

const day = '2026-12-31'
const now = Date.parse('2026-12-31T16:00:00Z')
const head = 'symbol,trade_date,open,high,low,close,pre_close,change,pct_chg,vol,amount'
const a = '600119.SH,20261231,25.00,25.99,24,25.03,25.02,0.01,0.0400,125.01,315.85123'
const b = '000002.SZ,20261231,12,22,10,12,,,,,'
const csv = [head, a, b].join('\n')
const parse = (s: unknown, receivedAt = now + 1, t = now + 2, signal = new AbortController().signal) =>
  readMarketTable(s, day, receivedAt, { requestedAt: now, clock: () => t }, signal)
afterEach(() => vi.useRealTimers())

it('仅限上海已经过完的已知开市日，跨年和午夜边界明确', () => {
  expect(tableDate(day, now)).toBe(true)
  expect(tableDate(day, now - 1)).toBe(false)
  for (const input of [
    null,
    [],
    {},
    '20261231',
    '2026-02-30',
    '2026-12-27',
    '2024-10-08',
    '2027-01-01',
    '2027-01-04',
    '2026-12-31 ',
    '2026-12-31/',
    '2026-12-31\n',
    day + '?x=1',
  ])
    expect(tableDate(input, now)).toBe(false)
  for (const n of [NaN, Infinity, 0, now - 0.5, Date.UTC(10000, 0, 1)])
    expect(tableDate(day, n)).toBe(false)
})

it('分、股和千元精确换算，未提供的三个字段独立留空，保留排除总数', async () => {
  const rows = [
    head,
    a,
    b,
    b.replace('000002.SZ', '920008.BJ'),
    a.replace('600119', '600120').replace('25.03', '25.033'),
    a.replace('600119', '600121').replace('125.01', '1.001'),
    a.replace('600119', '600122').replace('25.99', '25.01'),
  ]
  const r = await parse('\uFEFF' + rows.join('\r\n') + '\r\n')
  expect(r).toEqual({
    ok: true,
    table: {
      date: day,
      source: 'moneytree',
      requestedAt: now,
      receivedAt: now + 1,
      checkedAt: now + 2,
      total: 6,
      outside: 1,
      badPrice: 2,
      badActivity: 1,
      entries: [
        {
          symbol: '600119.SH',
          openFen: 2500,
          closeFen: 2503,
          lowFen: 2400,
          highFen: 2599,
          priorFen: 2502,
          shares: 12501,
          amountFen: 31585123,
        },
        {
          symbol: '000002.SZ',
          openFen: 1200,
          closeFen: 1200,
          lowFen: 1000,
          highFen: 2200,
          priorFen: null,
          shares: null,
          amountFen: null,
        },
      ],
    },
  })
})

it('重复、跨日、破损或涨跌方向冲突拒收全表，不回显原文', async () => {
  for (const raw of [
    undefined,
    '',
    'x',
    csv + '\n' + a,
    csv.replace('20261231', '20261230'),
    csv.replace('000002.SZ', '000002'),
    csv.replace('000002', '9999999'),
    csv + '\n\n',
    csv + '\nprivate-string',
    csv.replace('0.0400', '-0.04'),
    csv.replace(',0.01,', ',-0.01,'),
    csv.replace('amount', 'notional'),
    csv.replace('315.85123', '1'.repeat(33)),
    csv.replace('000002', '"000002"'),
    head + '\n' + (a + '\n').repeat(20001),
    ' '.repeat(4 * 1024 * 1024 + 1),
  ]) {
    expect(await parse(raw)).toEqual({ ok: false, issue: 'format' })
  }
  for (const raw of [
    head,
    head + '\n' + b.replace('000002.SZ', '920008.BJ'),
    head + '\n' + a.replace('315.85123', '1.000001'),
  ])
    expect(await parse(raw)).toEqual({ ok: false, issue: 'empty' })
  expect(await parse(csv, now - 1)).toEqual({ ok: false, issue: 'clock' })
  expect(await parse(csv, now, now - 1)).toEqual({ ok: false, issue: 'clock' })
})

it('批次间能取消，整表没有半成品', async () => {
  const stop = new AbortController()
  const rows = Array.from({ length: 300 }, (_, k) => a.replace('600119', String(600001 + k)))
  const running = parse([head, ...rows].join('\n'), now, now, stop.signal)
  stop.abort()
  expect(await running).toEqual({ ok: false, issue: 'cancelled' })
})

it('一次操作两步，只有日期，临时地址仅限原路径，限频不被换日清除', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now)
  const key = '/daily_kline/date/20261231.csv',
    origin = 'https://money-tree.eyunzhu.com' + key + '?response=json'
  const link = 'https://money-tree-data.eyunzhu.com' + key + '?sample=fiction'
  const ticket = (url: string) =>
    new Response(JSON.stringify({ code: 0, data: { url, expires_at: now / 1000 + 30, expires_in: 30 } }))
  const request = vi.fn(async (url: string, init: RequestInit) => {
    expect(init).toMatchObject({
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      method: 'GET',
    })
    return url === link ? new Response(csv) : ticket(link)
  })
  const reader = new QuoteReader(request)
  for (const bad of ['20261231', day + '?', { date: day }, null, '2027-01-01', '2027-01-05'])
    expect(await reader.marketTable(bad)).toEqual({ ok: false, issue: 'symbol' })
  expect(request).not.toHaveBeenCalled()
  for (let n = 0; n < 5; n++) {
    const r = await reader.marketTable(day)
    expect(r.ok).toBe(true)
    expect(JSON.stringify(r)).not.toMatch(/fiction|https|20261231|600119.SH,/)
  }
  expect(await reader.marketTable('2026-12-30')).toMatchObject({ ok: false, issue: 'limit' })
  expect(request.mock.calls.map(args => args[0])).toEqual(Array(5).fill([origin, link]).flat())
  expect(request.mock.calls[0][1].signal).toBe(request.mock.calls[1][1].signal)
  const swapped = vi.fn(async () => ticket(link.replace('1231', '1230')))
  expect((await new QuoteReader(swapped).marketTable(day)).ok).toBe(false)
  expect(swapped).toHaveBeenCalledTimes(1)
})
