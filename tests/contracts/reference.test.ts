import { afterEach, describe, expect, it, vi } from 'vitest'
import { QuoteReader, readQuote } from '../../apps/desktop/main/quotes'
import { compareReference } from '../../apps/desktop/renderer/quotes/basis'

const day = Date.parse('2026-04-16T00:00:00+08:00')
const at = day + 86400000 - 10
const data = {
  timestamp: [day - 2 * 86400000, day - 86400000, day],
  open: [10, 10.03, 10.01],
  high: [11, 11.1, 11],
  low: [9, 9.1, 9],
  close: [10.02, 10.04, 10.03],
  volume: [44, 55, 66],
  prev_close: [0, 0, 0],
  extra: 'private',
}
const symbol = '600667.SH'
const response = (doc: unknown) => new QuoteReader(async () => Response.json(doc)).reference(symbol)
afterEach(() => vi.useRealTimers())

describe('日线互核使用独立、免注册的历史原价', () => {
  it('只向固定免费主机手动发一次，同股请求只带不复权日线参数', async () => {
    vi.useFakeTimers({ now: at })
    const load = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ data }))
    const reader = new QuoteReader(load)
    for (const input of [
      'sh000001',
      '000001.SH',
      'test',
      '600667.SH&adjust=forward',
      '600667,600000',
      ['600667'],
      null,
      false,
    ]) {
      expect(await reader.reference(input)).toEqual({ ok: false, issue: 'symbol' })
    }
    expect(load).not.toHaveBeenCalled()
    const r = await reader.reference('sh600667')
    expect(load).toHaveBeenCalledOnce()
    expect(load.mock.calls[0]).toEqual([
      'https://free-api.tickflow.org/v1/klines?symbol=600667.SH&period=1d&count=30&adjust=none',
      {
        method: 'GET',
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        signal: expect.any(AbortSignal),
      },
    ])
    expect(r).toEqual({
      ok: true,
      history: {
        symbol,
        source: 'tickflow-free/klines',
        scope: 'personal-display',
        basis: 'unadjusted-per-request',
        identity: 'request-only',
        receivedAt: at,
        requestedAt: at,
        checkedAt: at,
        stale: false,
        degraded: false,
        cacheSeconds: null,
        activity: [
          { date: '2026-04-16', volume: 66, amount: null },
          { date: '2026-04-15', volume: 55, amount: null },
          { date: '2026-04-14', volume: 44, amount: null },
        ],
        bars: [
          { date: '2026-04-16', open: 10.01, high: 11, low: 9, last: 10.03 },
          { date: '2026-04-15', open: 10.03, high: 11.1, low: 9.1, last: 10.04 },
          { date: '2026-04-14', open: 10, high: 11, low: 9, last: 10.02 },
        ],
      },
    })
  })
  it('逐列检查日线时戳、行数、精度、顺序与日期。昨收字段不进入报价', async () => {
    vi.useFakeTimers({ now: at })
    for (const item of [
      { code: '600000.SH' },
      { symbol: '600667.SZ' },
      { period: '1m' },
      { adjust: 'forward' },
      { fq: 'qfq' },
      { timestamp: [day - 86400000, day, day] },
      { timestamp: [day - 86400000, day, day + 86400000] },
      { timestamp: [...data.timestamp].reverse() },
      { timestamp: [day - 4 * 86400000, day - 86400000, day] },
      { timestamp: data.timestamp.map(n => n / 1000) },
      { timestamp: [Number.NaN, day - 86400000, day] },
      { timestamp: [1, 2, 3] },
      { timestamp: [day - 86400000, day] },
      { open: false },
      { high: [11, 11] },
      { close: [1, 1, 1] },
      { close: [10, 10.044, 11] },
      { high: [11, '11.1', 11] },
      { low: [9, -1, 9] },
      { low: [9, null, 9] },
      { stale: 0 },
      { timestamp: Array(31).fill(day) },
    ])
      expect(await response({ data: { ...data, ...item } })).toEqual({ ok: false, issue: 'format' })
    for (const envelope of [
      { symbol: '600000.SH' },
      { period: '1M' },
      { adjust: 'qfq' },
      { adjustment: 'none' },
      { degraded: 0 },
      { ok: 'yes' },
    ]) {
      expect(await response({ ...envelope, data })).toEqual({ ok: false, issue: 'format' })
    }
    expect(await response({ code: 503, data })).toEqual({ ok: false, issue: 'upstream' })
    expect(await response({ error: 'private', data })).toEqual({ ok: false, issue: 'upstream' })
    expect(await response({ data: { timestamp: [], open: [], high: [], low: [], close: [] } })).toEqual({
      ok: false,
      issue: 'empty',
    })
  })
  it('排除首次请求日，单侧与差异逐日分开核算，不把日期替换成接收时刻', async () => {
    const first = readQuote(
      {
        ok: true,
        endpoint: 'quote',
        data: [
          { date: '2026-04-16', open: 10.01, high: 11, low: 9, last: 10.03 },
          { date: '2026-04-15', open: 10.03, high: 11.1, low: 9.1, last: 10.04 },
          { date: '2026-04-14', open: 9.99, high: 11, low: 9, last: 10.03 },
          { date: '2026-04-13', open: 9.99, high: 11, low: 9, last: 10.03 },
        ],
      },
      symbol,
      at,
    )
    vi.useFakeTimers({ now: at + 100 })
    const ref = await response({
      code: 200,
      symbol,
      data: { ...data, period: '1d', adjust: 'none', stale: true },
    })
    if (!first.ok || !ref.ok) throw Error()
    expect(ref.history.identity).toBe('market-and-code')
    expect(ref.history.stale).toBe(true)
    const aligned = compareReference(first.quote, ref.history)
    expect(aligned).toMatchObject({
      paired: 2,
      equal: 1,
      single: 1,
      changed: 1,
      skipped: 1,
      cutoff: '2026-04-16',
    })
    expect(aligned?.rows.map(r => r.differences)).toEqual([[], ['last', 'open'], null])
    expect(compareReference(first.quote, { ...ref.history, requestedAt: at - 1 })).toBeNull()
    expect(compareReference(first.quote, { ...ref.history, symbol: '000001.SZ' })).toBeNull()
    expect(first.quote.evidence.referenceClose).toBeNull()
    expect(first.quote.evidence.eventAt).toBeNull()
  })
  it('全局在途和限流，不向另一服务补查', async () => {
    vi.useFakeTimers({ now: at })
    const load = vi.fn(async () => new Response(null, { status: 429 }))
    const reader = new QuoteReader(load)
    const job = reader.reference(symbol)
    expect(await reader.breadth()).toEqual({ ok: false, issue: 'busy' })
    expect(await job).toEqual({ ok: false, issue: 'limit', retryAt: at + 60000 })
    expect(await reader.get(symbol)).toEqual({ ok: false, issue: 'limit', retryAt: at + 60000 })
    expect(load).toHaveBeenCalledOnce()
    const denied = vi.fn(async () => new Response(null, { status: 403 }))
    expect(await new QuoteReader(denied).reference(symbol)).toEqual({
      ok: false,
      issue: 'unavailable',
      connection: { source: 'tickflow', reason: 'denied' },
    })
    expect(denied).toHaveBeenCalledOnce()
  })
})
