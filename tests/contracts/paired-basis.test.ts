import { afterEach, expect, it, vi } from 'vitest'
import { isSessionPair, type AdjustedHistory, type LongHistory } from '@stock/contracts'
import { QuoteReader } from '../../apps/desktop/main/quotes'
import { pairedBasis } from '../../apps/desktop/renderer/quotes/pairedBasis'
import { adjustedGap } from '../../apps/desktop/renderer/quotes/ratioBreaks'

const stamp = Date.parse('2027-01-01T00:00:00+08:00')
const start = '2026-10-16',
  end = '2026-10-19',
  symbol = '600667.SH'
const q = { symbol, start, end }
const bar = (date: string, last = 10) => ({ date, open: 10, high: 12, low: 9, last })
const common = {
  symbol,
  scope: 'personal-display' as const,
  identity: 'request-only' as const,
  checkedAt: stamp,
  receivedAt: stamp,
  requestedAt: stamp,
  stale: false,
  degraded: false,
  cacheSeconds: null,
}
const raw: LongHistory = {
  ...common,
  kind: 'long',
  basisEcho: false,
  source: 'tickflow-free/klines',
  basis: 'unadjusted-per-request',
  bars: [bar('2026-10-20'), bar(end), bar(start, 11)],
}
const ratio: LongHistory = {
  ...raw,
  basis: 'ratio-forward-per-request',
  bars: [bar(end), bar(start, 10.995)],
}
const extra: AdjustedHistory = {
  ...common,
  basis: 'forward-per-guide',
  source: 'ashareapi/kline',
  bars: [bar(end), bar(start, 11)],
}
const response = { ok: true, endpoint: 'kline', data: extra.bars }
function reader(result: unknown) {
  const get = vi.fn(async (_url: string, _init: RequestInit) => Response.json(result))
  return { get, client: new QuoteReader(get) }
}
afterEach(() => vi.useRealTimers())

it('只发两个已结束的相邻开市日，按规范代码校验，去掉不用的响应字段', async () => {
  vi.useFakeTimers().setSystemTime(stamp)
  const { get, client } = reader({
    ...response,
    detail: 'PRIVATE',
    data: extra.bars.map(x => ({ ...x, volume: 5 })),
  })
  const result = await client.rangeAdjusted(q)
  expect(get).toHaveBeenCalledTimes(1)
  expect(get.mock.calls[0][0]).toBe(
    'https://api.ashareapi.com/v1/kline?code=sh600667&period=day&count=2&start=2026-10-16&end=2026-10-19',
  )
  expect(get.mock.calls[0][1]).toMatchObject({
    credentials: 'omit',
    method: 'GET',
    cache: 'no-store',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
  })
  expect(result).toEqual({ ok: true, history: extra })
  expect(JSON.stringify(result)).not.toContain('PRIVATE')
  const sz = reader(response)
  await sz.client.rangeAdjusted({ ...q, symbol: '000001.SZ' })
  expect(sz.get.mock.calls[0][0]).toContain('code=sz000001&')
})

it('检查跨周末、跨休市、闰日、日历首尾，拒绝未来、任意范围与附加字段', async () => {
  vi.useFakeTimers().setSystemTime(stamp)
  const { get, client } = reader(response)
  for (const input of [
    {},
    null,
    [q],
    Object.create(q),
    { ...q, path: 'any' },
    { ...q, symbol: '000001.SH' },
    { ...q, symbol: '600667' },
    { ...q, start: end, end: start },
    { ...q, start: end },
    { ...q, start: '2026-10-15' },
    { ...q, end: '2026-10-18' },
    { ...q, start: '2026-10-16&count=2' },
    { ...q, start: '2026-01-32' },
    { ...q, start: '2027-01-04', end: '2027-01-05' },
    { ...q, start: '2021-03-09', end: '2021-03-10' },
    { ...q, start: 1 },
    { ...q, end: null },
  ])
    expect(await client.rangeAdjusted(input)).toEqual({ ok: false, issue: 'symbol' })
  vi.setSystemTime(Date.parse(end + 'T23:59:59+08:00'))
  expect((await client.rangeAdjusted(q)).ok).toBe(false)
  expect(get).not.toHaveBeenCalled()
  for (const [start, end] of [
    ['2026-09-30', '2026-10-08'],
    ['2024-02-29', '2024-03-01'],
    ['2024-12-31', '2025-01-02'],
  ])
    expect(isSessionPair({ start, end, symbol }, '2027-01-01')).toBe(true)
})

it('任一天无效整组拒绝，限流与其他手查共用', async () => {
  vi.useFakeTimers().setSystemTime(stamp)
  for (const bad of [
    { data: [bar(end)] },
    { data: [bar(start), bar(end)] },
    { data: [bar(end), bar(end)] },
    { data: [bar(end), bar('2026-10-15')] },
    { data: [bar(end), bar(start), bar('2026-10-15')] },
    { data: [bar(end), bar(start, 13)] },
    { data: [bar(end), bar(start, 10.0000001)] },
    { data: [bar(end), { ...bar(start), symbol: '000001.SZ' }] },
    { range_capped: true },
    { range_capped: {} },
    { period: 'm1' },
    { fq: 'forward' },
    { code: '000001' },
  ]) {
    expect(await reader({ ...response, ...bad }).client.rangeAdjusted(q)).toMatchObject({
      ok: false,
      issue: 'format',
    })
  }
  const { get, client } = reader({ ...response, data: [bar(end)], retry_after_s: 12 })
  expect(await client.rangeAdjusted(q)).toMatchObject({
    ok: false,
    issue: 'format',
    retryAt: stamp + 12000,
  })
  expect(await client.reference(symbol)).toMatchObject({ ok: false, issue: 'limit' })
  expect(get).toHaveBeenCalledTimes(1)
})

it('两侧跨度不同按日对齐，不补缺项，不把四舍五入后相等算作严格相等', () => {
  const result = pairedBasis(q, raw, ratio, extra)
  expect(result.counts).toEqual({ equal: 7, half: 1, one: 0, larger: 0, rounded: 8, raw: 8 })
  expect(result.dates[1].items.at(-1)).toMatchObject({
    field: 'last',
    band: 'half',
    rounded: true,
    original: 11,
    ratio: 10.995,
    difference: '+0.005000000',
  })
  for (const updated of [
    { checkedAt: stamp - 1 },
    { requestedAt: stamp - 1 },
    { receivedAt: stamp + 1 },
    { symbol: '000001.SZ' },
    { bars: [bar(end)] },
    { bars: [bar(start), bar(end)] },
    { bars: [bar(end), bar(start, 0)] },
    { bars: [bar(end), bar(start, 10.0000001)] },
  ])
    expect(() => pairedBasis(q, raw, ratio, { ...extra, ...updated })).toThrow()
  expect(() => pairedBasis(q, ratio, raw, extra)).toThrow()
  expect(() => pairedBasis(q, raw, { ...ratio, bars: [bar(start)] }, extra)).toThrow()
})

it('围绕半分和一分边界用独立整数计算复核两个方向', () => {
  let n = 0
  for (const value of [2, 1200, 12345678, 99999999999]) {
    for (const d of [
      -10001, -10000, -9999, -5001, -5000, -4999, -1, 0, 1, 4999, 5000, 5001, 9999, 10000, 10001,
    ]) {
      for (const offset of [0, 1, 4999, 5000, 5001, 9999]) {
        const a = value * 10000 + offset
        const b = a + d
        const expected =
          d === 0 ? 'equal' : Math.abs(d) <= 5000 ? 'half' : Math.abs(d) <= 10000 ? 'one' : 'larger'
        const result = adjustedGap(a / 1e6, b / 1e6)
        expect(result.band).toBe(expected)
        expect(result.rounded).toBe(Math.floor((b + 5000) / 10000) * 10000 === a)
        n++
      }
    }
  }
  expect(n).toBe(360)
})
