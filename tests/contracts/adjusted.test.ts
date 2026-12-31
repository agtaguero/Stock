import { afterEach, describe, expect, it, vi } from 'vitest'
import { QuoteReader, readQuote } from '../../apps/desktop/main/quotes'
import { compareDays, gap, priceText } from '../../apps/desktop/renderer/quotes/basis'

const at = Date.parse('2026-04-16T15:59:59.000Z')
const ticker = '600000.SH'
const bar = {
  date: '2026-04-15',
  open: '10',
  last: '10.2',
  low: 9,
  high: 12,
  amount: 80,
  volume: 42,
  private: 'omit',
}
const prices = { ok: true, endpoint: 'kline', data: [{ ...bar, last: '10.123456' }] }
const raw = { ok: true, endpoint: 'quote', data: [bar] }
const response = (value: unknown) => new Response(JSON.stringify(value))
afterEach(() => vi.useRealTimers())

describe('手动核对同股的两种日线价格', () => {
  it('只接收规范代码，固定日线、单个标的和条数，不传凭据或路径', async () => {
    vi.useFakeTimers({ now: at })
    const load = vi.fn(async (_url: string, _init: RequestInit) =>
      response({ ...prices, source: 'private', code: 'sh600000' }),
    )
    const reader = new QuoteReader(load)
    for (const candidate of [
      'sh600000,sh600001',
      '600000.SZ',
      '000001.SH',
      '600000&period=m1',
      'https://example.test',
      { symbol: ticker },
    ])
      expect(await reader.adjusted(candidate)).toEqual({ ok: false, issue: 'symbol' })
    expect(load).not.toHaveBeenCalled()
    const output = await reader.adjusted('sh600000')
    expect(load).toHaveBeenCalledOnce()
    expect(load.mock.calls[0]).toEqual([
      'https://api.ashareapi.com/v1/kline?code=sh600000&period=day&count=30',
      {
        method: 'GET',
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        signal: expect.any(AbortSignal),
      },
    ])
    expect(output).toEqual({
      ok: true,
      history: {
        source: 'ashareapi/kline',
        basis: 'forward-per-guide',
        scope: 'personal-display',
        identity: 'market-and-code',
        requestedAt: at,
        receivedAt: at,
        checkedAt: at,
        symbol: ticker,
        stale: false,
        cacheSeconds: null,
        degraded: false,
        bars: [{ date: '2026-04-15', open: 10, high: 12, low: 9, last: 10.123456 }],
      },
    })
    expect(JSON.stringify(output)).not.toMatch(/private|amount|lots|volume|turnover|omit|unadjusted/)
    expect(readQuote({ ...prices, endpoint: 'quote' }, ticker, at)).toEqual({
      ok: false,
      issue: 'format',
    })
    expect(readQuote(prices, ticker, at)).toEqual({ ok: false, issue: 'format' })
  })
  it('拒绝相邻协议、复权标记、错误市场、日历或精度，不接纳超长记录', async () => {
    vi.useFakeTimers({ now: at })
    const badRow = (change: object) => ({ ...prices, data: [{ ...bar, ...change }] })
    for (const item of [
      raw,
      { ...prices, code: '000001' },
      { ...prices, period: 'week' },
      { ...prices, fq: 'hfq' },
      badRow({ adjustflag: '1' }),
      badRow({ symbol: '600001.SH' }),
      badRow({ period: 'm1' }),
      badRow({ date: '2026-04-18' }),
      badRow({ date: '2026-04-06' }),
      badRow({ last: '10.0000001' }),
      badRow({ last: false }),
      badRow({ high: '11e0' }),
      badRow({ high: 0 }),
      badRow({ low: 10.5 }),
      { ...prices, data: [bar, bar] },
      { ...prices, data: [{ ...bar, date: '2026-04-13' }, bar] },
      { ...prices, data: Array(31).fill(bar) },
    ])
      expect(await new QuoteReader(async () => response(item)).adjusted(ticker)).toEqual({
        ok: false,
        issue: 'format',
      })
  })
  it('共享在途与冷却限制，不能用另一个按钮避开等待', async () => {
    vi.useFakeTimers({ now: at })
    const load = vi.fn(async (url: string) => response(url.includes('/kline?') ? prices : raw))
    const reader = new QuoteReader(load)
    const running = reader.adjusted(ticker)
    expect(await reader.get(ticker)).toEqual({ ok: false, issue: 'busy' })
    expect((await running).ok).toBe(true)
    for (let i = 0; i < 4; i++)
      expect((await (i % 2 ? reader.get(ticker) : reader.adjusted(ticker))).ok).toBe(true)
    expect(await reader.get(ticker)).toEqual({ ok: false, issue: 'limit', retryAt: at + 60000 })
    expect(await reader.adjusted(ticker)).toEqual({ ok: false, issue: 'limit', retryAt: at + 60000 })
    expect(load).toHaveBeenCalledTimes(5)
  })
  it('两份接收即使跨过上海午夜，只比较原始请求前的共同交易日，差价保留六位', async () => {
    vi.useFakeTimers({ now: at + 5000 })
    const day = (date: string) => ({ ...bar, date: '2026-04-' + date })
    const left = readQuote(
      { ...raw, data: [day('16'), day('15'), day('14'), day('13')] },
      ticker,
      at + 2000,
      { requestedAt: at, clock: () => at + 3000 },
    )
    const right = await new QuoteReader(async () =>
      response({
        ...prices,
        stale: true,
        stale_age_s: 9,
        degraded: true,
        data: [
          day('17'),
          day('16'),
          { ...day('15'), open: 9.9, last: '10.200001' },
          day('13'),
          day('10'),
        ],
      }),
    ).adjusted(ticker)
    if (!left.ok || !right.ok) throw Error('invalid fixture')
    const a = left.quote,
      b = right.history
    expect(b).toMatchObject({ degraded: true, stale: true, cacheSeconds: 9, identity: 'request-only' })
    const result = compareDays(a, b)
    expect(result).toMatchObject({
      paired: 2,
      equal: 1,
      changed: 1,
      single: 2,
      cutoff: '2026-04-16',
      skipped: 2,
    })
    expect(result?.rows.map(r => [r.date, r.differences])).toEqual([
      ['2026-04-15', ['last', 'open']],
      ['2026-04-14', null],
      ['2026-04-13', []],
      ['2026-04-10', null],
    ])
    expect(compareDays(a, { ...b, requestedAt: at })).toBeNull()
    expect(compareDays(a, { ...b, symbol: '000001.SZ' })).toBeNull()
    expect(compareDays(a, { ...b, bars: [...b.bars, b.bars.at(-1)!] })).toBeNull()
    expect(compareDays(a, { ...b, bars: b.bars.slice(-1) })).toMatchObject({
      paired: 0,
      equal: 0,
      single: 4,
    })
  })
  it('展示差额的方向、分以下精度和末尾零', () => {
    expect(gap(10.2, 10.200001)).toBe('+0.000001')
    expect(gap(12.01, 12)).toBe('−0.01')
    expect(gap(10, 10)).toBe('0.00')
    expect(gap(0.01, 0.09)).toBe('+0.08')
    expect(priceText(1.23004)).toBe('1.23004')
    expect(priceText(10)).toBe('10.00')
    expect(gap(9_000_000_000_000, 0.000001)).toBe('−8999999999999.999999')
  })
})
