import { afterEach, describe, expect, it, vi } from 'vitest'
import { longSession, quoteSession, type LongHistory } from '@stock/contracts'
import { QuoteReader } from '../../apps/desktop/main/quotes'
import { compareLong, displayPrice, longCutoff } from '../../apps/desktop/renderer/quotes/longHistory'
import { buckets } from '../../apps/desktop/renderer/quotes/candles'

const time = (date: string) => Date.parse(date + 'T00:00:00+08:00')
const now = time('2027-01-01')
const days = Array.from({ length: 365 * 5 + 1 }, (_, i) =>
  new Date(Date.UTC(2022, 0, 1 + i)).toISOString().slice(0, 10),
).filter(d => longSession(d))
const raw = { symbol: '000001.SZ', adjust: 'none' } as const
const adjusted = { ...raw, adjust: 'forward' } as const
function series(n = 1000, value = 10) {
  const values = () => Array(n).fill(value) as number[]
  return {
    timestamp: days.slice(-n).map(time),
    open: values(),
    close: values(),
    high: values(),
    low: values(),
  }
}
async function query(data: unknown, q: unknown = raw) {
  vi.useFakeTimers().setSystemTime(now)
  return new QuoteReader(async () => Response.json(data)).longHistory(q)
}
async function result(adjust = false, n = 1000): Promise<LongHistory> {
  const r = await query({ data: series(n, adjust ? 9.878740130819753 : 10) }, adjust ? adjusted : raw)
  if (!r.ok) throw Error('fixture ' + r.issue)
  return r.history
}
afterEach(() => vi.useRealTimers())

describe('千条历史日线的严格独立入口', () => {
  it('不改变原有实验日历，覆盖新增休市、周末和首尾开市日', () => {
    for (const y of [2022, 2023, 2024]) {
      const list = days.filter(d => d.startsWith(String(y)))
      expect(list).toHaveLength(242)
      expect(quoteSession(list[0])).toBeNull()
    }
    for (const d of [
      '2022-01-03',
      '2022-02-05',
      '2022-04-05',
      '2022-05-04',
      '2022-09-12',
      '2022-10-07',
      '2023-01-02',
      '2023-01-27',
      '2023-04-05',
      '2023-05-03',
      '2023-06-23',
      '2023-09-29',
      '2023-10-06',
      '2024-02-09',
      '2024-02-18',
      '2024-04-07',
      '2024-05-01',
      '2024-06-10',
      '2024-09-17',
      '2024-10-07',
      '2024-11-31',
      '2022-02-29',
      '2023-02',
      'x',
    ])
      expect(longSession(d), d).toBe(false)
    for (const d of [
      '2022-01-04',
      '2022-02-07',
      '2023-01-03',
      '2023-01-30',
      '2024-02-08',
      '2024-02-19',
      '2024-02-29',
      '2024-10-08',
    ])
      expect(longSession(d), d).toBe(true)
    expect(longSession('2021-12-31')).toBeNull()
    expect(longSession('2028-05-05')).toBeNull()
  })
  it('单标的、两种价格、固定请求参数，没有凭据、跳转或隐式翻页', async () => {
    vi.useFakeTimers().setSystemTime(now)
    const transport = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({ data: series() }),
    )
    const reader = new QuoteReader(transport)
    for (const p of [
      null,
      {},
      raw.symbol,
      { symbol: '000001', adjust: 'none' },
      { ...raw, symbol: '000001.SH' },
      { ...raw, symbol: '000001.SZ\n' },
      { ...raw, adjust: 'backward' },
      { ...raw, adjust: 'none&count=1' },
      { ...raw, count: 1001 },
      Object.create(raw),
    ])
      expect(await reader.longHistory(p)).toEqual({ ok: false, issue: 'symbol' })
    expect(transport).not.toHaveBeenCalled()
    for (const q of [raw, adjusted]) {
      const r = await reader.longHistory(q)
      expect(r).toMatchObject({
        ok: true,
        history: { identity: 'request-only', symbol: raw.symbol, kind: 'long', basisEcho: false },
      })
      expect(transport).toHaveBeenLastCalledWith(
        'https://free-api.tickflow.org/v1/klines?symbol=000001.SZ&period=1d&count=1000&adjust=' +
          q.adjust,
        expect.objectContaining({
          method: 'GET',
          credentials: 'omit',
          redirect: 'error',
          cache: 'no-store',
        }),
      )
    }
    expect(transport).toHaveBeenCalledTimes(2)
    expect(await reader.history({ kind: 'stock', symbol: raw.symbol })).toMatchObject({
      ok: false,
      issue: 'format',
    })
    expect(await reader.reference(raw.symbol)).toMatchObject({ ok: false, issue: 'format' })
  })
  it('给衍生价保留浮点精度，原价不得按分舍入放行', async () => {
    const data = series(10, 9.878740130819753)
    expect(await query({ data })).toMatchObject({ ok: false, issue: 'format' })
    const r = await query(
      { data: { ...data, adjust: 'forward', symbol: raw.symbol }, adjust: 'forward' },
      adjusted,
    )
    if (!r.ok) throw Error('fixture')
    expect(r.history).toMatchObject({
      basis: 'ratio-forward-per-request',
      basisEcho: true,
      identity: 'market-and-code',
    })
    expect(r.history.bars[0].last).toBe(data.close.at(-1))
    expect(displayPrice(r.history, r.history.bars[0].last)).toBe('≈9.878740')
    expect(displayPrice(await result(false, 2), 10)).toBe('10.00')
    expect(await query({ data: { ...data, adjust: 'none' } }, adjusted)).toMatchObject({ ok: false })
  })
  it('拒绝错码、口径冲突、乱序、非交易日、越界份数和非法数值', async () => {
    const base = series(1)
    for (const data of [
      { ...base, code: '600667.SH' },
      { ...base, symbol: '000001.SH' },
      { ...base, adjust: 'none' },
      { ...base, period: '5m' },
      { ...base, adjustflag: null },
      { ...base, market: 'SH' },
      { ...base, low: [11] },
      { ...base, open: ['10'] },
      { ...base, timestamp: [time('2024-02-09')] },
      { ...base, timestamp: [time('2027-01-04')] },
      { ...series(2), timestamp: [time('2026-12-30'), time('2026-12-30')] },
      { ...series(2), timestamp: [time('2026-12-30'), time('2026-12-29')] },
      { ...base, timestamp: [1] },
      { ...base, close: [] },
      series(1001),
      series(1, 0),
      series(1, 1e-7),
      series(1, 1e9),
    ]) {
      expect(await query({ data }, adjusted)).toEqual({ ok: false, issue: 'format' })
    }
    expect(await query({ data: base, adjust: 'forward' })).toMatchObject({ ok: false, issue: 'format' })
    expect(await query({ data: base, extra: 'x'.repeat(512 * 1024) })).toMatchObject({ ok: false })
  })
  it('三种周期只画完整的已知交易日，缺行不填，两个序列缺口分别计数', async () => {
    const a = await result(),
      b = await result(true)
    expect(buckets(a, b, 'day')).toMatchObject({ days: 1000, drawn: 1000 })
    const first = a.bars.at(-1)!.date
    expect(first < '2023-01-01').toBe(true)
    const week = buckets(b, a, 'week'),
      month = buckets(a, b, 'month')
    expect(week.drawn).toBeGreaterThan(180)
    expect(month.drawn).toBeGreaterThan(45)
    const last = a.bars[0].date
    a.bars.splice(19, 1)
    b.bars.splice(23, 1)
    for (const x of [a, b]) x.bars.splice(30, 1)
    const pair = compareLong(a, b)
    expect(pair).toMatchObject({
      matched: 997,
      rawOnly: 1,
      adjustedOnly: 1,
      neither: 1,
      outside: 0,
      ignored: 0,
    })
    expect(pair.rows.at(-1)?.date).toBe(last)
    expect(buckets(b, a, 'week').drawn).toBeLessThan(week.drawn)
    expect(buckets(a, b, 'month').drawn).toBeLessThan(month.drawn)
    expect(() => compareLong(b, a)).toThrow()
    expect(() => compareLong(a, { ...b, symbol: '600667.SH' })).toThrow()
    expect(() => compareLong(a, a)).toThrow()
  })
  it('跨午夜使用较早请求截止，旧日历之外单列，时间倒退停算', async () => {
    const a = await result(false, 3),
      b = await result(true, 3)
    a.requestedAt = now - 1
    a.bars.push({ ...a.bars[0], date: '2021-12-31' })
    expect(compareLong(a, b)).toMatchObject({ before: '2026-12-31', ignored: 2, matched: 2, outside: 1 })
    expect(buckets(b, a, 'day').days).toBe(2)
    expect(longCutoff(a)).toBe('2026-12-31')
    expect(() => longCutoff({ ...a, checkedAt: a.receivedAt - 1 })).toThrow()
    expect(() => longCutoff({ ...a, kind: 'stock' } as never)).toThrow()
    expect(() => longCutoff({ ...a, bars: a.bars.slice().reverse() })).toThrow()
    expect(() => longCutoff({ ...a, bars: b.bars })).toThrow()
  })
})
