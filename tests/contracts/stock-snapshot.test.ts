import { afterEach, describe, expect, it, vi } from 'vitest'
import { readSnapshot } from '../../apps/desktop/main/stockSnapshot'
import { QuoteReader, readQuote } from '../../apps/desktop/main/quotes'
import { snapshotUpdate, snapshotReview } from '../../apps/desktop/renderer/quotes/snapshotReview'

const symbol = '600000.SH'
const date = '2026-12-30'
const at = Date.parse('2026-12-31T16:00:00Z')
const single = {
  symbol: '600000',
  kline_date: date,
  kline_sas: 'do not send',
  is_st: true,
  is_suspend: false,
  volume: 4389.12,
  amount: 10094976.55,
  close: 23.01,
}
const packet = (changes: object = {}) => ({
  success: true,
  data: { result: { ...single, ...changes, name: 'private', industry: 'private' } },
})
const read = (body: unknown, requestedAt = at, receivedAt = at, checkedAt = at) =>
  readSnapshot(body, symbol, receivedAt, { requestedAt, clock: () => checkedAt })
const bad = { ok: false, issue: 'format' }
const clock = { ok: false, issue: 'clock' }
function snapshot() {
  const r = read(packet())
  if (!r.ok) throw Error()
  return r.snapshot
}
function daily() {
  const r = readQuote(
    {
      ok: true,
      endpoint: 'quote',
      data: [{ date, last: 23.01, open: 22, low: 21, high: 24, volume: 4389.12, amount: 10094977.55 }],
    },
    symbol,
    at,
  )
  if (!r.ok) throw Error('daily')
  return r.quote
}
afterEach(() => vi.useRealTimers())

describe('个股价格与状态快照', () => {
  it('固定匿名读取且保留回显，拒绝自定义代码、端点或附加参数', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(at)
    const transport = vi.fn(async (_url: string, _init: RequestInit) => Response.json(packet()))
    const reader = new QuoteReader(transport)
    for (const input of [
      null,
      {},
      17,
      undefined,
      [],
      [symbol],
      { symbol },
      symbol + '\n',
      '600000',
      '000001.SH',
      symbol + ' ',
      '600000.SZ',
      '600000.sh',
      '600000.S\0H',
      'SH600000',
      'sh.600000',
      '600000.SH"',
      new String(symbol),
    ]) {
      expect(await reader.stockSnapshot(input)).toEqual({ ok: false, issue: 'symbol' })
    }
    expect(transport).not.toHaveBeenCalled()
    expect(await reader.stockSnapshot(symbol)).toEqual({ ok: true, snapshot: snapshot() })
    expect(transport).toHaveBeenCalledTimes(1)
    const [url, init] = transport.mock.calls[0]
    expect(url).toBe('https://api.winmale.com/v1/analysis/xs/eval')
    expect(init).toMatchObject({
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    })
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', Accept: 'application/json' })
    expect(JSON.parse(String(init.body))).toEqual({
      symbol: '600000',
      xs_lines: ['return kline.snapshot("600000")'],
      args: { 'print.plain': true },
      script_files: {},
      mode: 'call',
      market: 'cn',
    })
  })
  it('只保留数值、代码、日期、标记是否存在和三段本机时间', () => {
    expect(read(packet(), at - 300, at - 5, at)).toEqual({
      ok: true,
      snapshot: {
        source: 'wmshare/snapshot',
        symbol,
        date,
        sampledLabel: true,
        special: true,
        suspended: false,
        closeFen: 2301,
        shares: 438912,
        amountFen: 1009497655,
        requestedAt: at - 300,
        receivedAt: at - 5,
        checkedAt: at,
      },
    })
    expect(
      readSnapshot(packet({ symbol: '000001' }), '000001.SZ', at, { requestedAt: at, clock: () => at }),
    ).toMatchObject({ ok: true, snapshot: { symbol: '000001.SZ' } })
    expect(readSnapshot(packet(), '600000', at, { requestedAt: at, clock: () => at })).toEqual({
      ok: false,
      issue: 'symbol',
    })
  })
  it('标记缺失、未标和被标逐项分开，停牌缺价不填零', () => {
    for (const a of [null, true, false, undefined])
      for (const b of [null, true, false, undefined])
        for (const t of ['   ', null, undefined, 'no zone']) {
          const p = read(packet({ is_st: a, is_suspend: b, kline_sas: t, amount: null, volume: null }))
          expect(p).toMatchObject({
            ok: true,
            snapshot: {
              special: a ?? null,
              suspended: b ?? null,
              sampledLabel: !!t?.trim(),
              shares: null,
              amountFen: null,
            },
          })
          expect(read(packet({ close: null, is_st: a, is_suspend: b }))).toMatchObject(
            b === true ? { ok: true, snapshot: { closeFen: null } } : bad,
          )
        }
  })
  it('拒绝错误、空白、非对象、串号、异日或调整语义', () => {
    expect(read({ success: false, error: 'private' })).toEqual({ ok: false, issue: 'upstream' })
    for (const result of [null, []])
      expect(read({ success: true, data: { result } })).toEqual({ ok: false, issue: 'empty' })
    for (const v of [
      undefined,
      null,
      false,
      '',
      [],
      single,
      { success: true, data: {} },
      { data: { result: single } },
      { success: true, data: { result: [single] } },
    ])
      expect(read(v)).toEqual(bad)
    for (const symbol of [undefined, '600000.SH']) expect(read(packet({ symbol }))).toEqual(bad)
    for (const change of [
      { symbol: '000000' },
      { code: '000001' },
      { sym: 0 },
      { market: 'hk' },
      { date: '2026-12-31' },
      { trading_day: '2026-12-31' },
      { adjust: null },
      { exchange: 'SZ' },
      { currency: 'CNY' },
      { symbols: ['600000'] },
      { fq: 0 },
      { period: 'day' },
      { adjustment: 'none' },
    ]) {
      expect(read(packet(change))).toEqual(bad)
      expect(read({ ...packet(), ...change })).toEqual(bad)
      expect(read({ success: true, data: { ...packet().data, ...change } })).toEqual(bad)
    }
  })
  it('限制小数、数量级和状态类型', () => {
    for (const k of ['amount', 'volume', 'close'])
      for (const n of [Infinity, -1, NaN, 1.002, 1e15, '1', true, {}, []])
        expect(read(packet({ [k]: n }))).toEqual(bad)
    for (const k of ['is_st', 'is_suspend'])
      for (const x of [0, 1, 'false', 'true', {}, []]) expect(read(packet({ [k]: x }))).toEqual(bad)
    for (const t of [false, 1, {}, [], 'x'.repeat(129)])
      expect(read(packet({ kline_sas: t }))).toEqual(bad)
    expect(read(packet({ close: 0, is_suspend: true }))).toEqual(bad)
    expect(read(packet({ volume: 0, amount: 0 }))).toMatchObject({
      ok: true,
      snapshot: { shares: 0, amountFen: 0 },
    })
  })
  it('按请求发出时的上海日期核对，覆盖午夜、假期、时钟回退和超界', () => {
    for (const d of [
      undefined,
      null,
      20261230,
      date + ' ',
      '2026-2-03',
      '2027-01-01',
      '2027-01-04',
      '2026-12-26',
      '2026-10-01',
      '2026-02-29',
      '1990-11-30',
    ])
      expect(read(packet({ kline_date: d }))).toEqual(bad)
    const start = Date.parse(date + 'T00:00:00+08:00')
    expect(read(packet(), start - 1)).toEqual(bad)
    expect(read(packet(), start)).toMatchObject({ ok: true })
    for (const v of [Infinity, NaN, 0, -100, at + 0.5, Date.UTC(10000, 0, 1)]) {
      expect(read(packet(), v)).toEqual(clock)
      expect(read(packet(), at, v)).toEqual(clock)
      expect(read(packet(), at, at, v)).toEqual(clock)
    }
    expect(read(packet(), at, at - 1)).toEqual(clock)
    expect(read(packet(), at, at, at - 1)).toEqual(clock)
  })
  it('只在代码、日期与原价来源相同时分别比较价量额，精度超界不舍入', () => {
    const s = snapshot(),
      q = daily()
    const d = q.bars[0]
    expect(snapshotReview(s, q)).toMatchObject({
      price: '相同',
      volume: '相同',
      amount: '不同',
      latest: true,
      requestOnly: true,
    })
    expect(snapshotReview({ ...s, date: '2026-12-29' }, q)).toBeNull()
    expect(snapshotReview(s)).toBeNull()
    expect(snapshotReview(s, { ...q, symbol: '000001.SZ' })).toBeNull()
    expect(snapshotReview(s, { ...q, bars: [d, d] })).toBeNull()
    expect(
      snapshotReview(s, {
        ...q,
        bars: [
          { ...d, date: '2026-12-31' },
          { ...d, amount: 1.003, lots: null, last: 23.02 },
        ],
        stale: true,
      }),
    ).toMatchObject({ price: '不同', volume: '缺项', amount: '精度不同', latest: false, delayed: true })
    expect(snapshotReview({ ...s, closeFen: null }, q)?.price).toBe('缺项')
    expect(snapshotUpdate(s, symbol, s)).toBe('')
    expect(snapshotUpdate(s, '000001.SZ')).toContain('代码')
    expect(snapshotUpdate(s, symbol, { ...s, checkedAt: at + 1 })).toContain('时间')
    expect(snapshotUpdate(s, symbol, { ...s, date: '2026-12-31' })).toContain('早于')
  })
  it('失败即停，受现有冷却限制，不泄漏服务文本，也不触发其他源', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(at)
    const transport = vi.fn(async () => new Response('private', { status: 403 }))
    const reader = new QuoteReader(transport)
    for (let i = 0; i < 5; i++)
      expect(await reader.stockSnapshot(symbol)).toEqual({
        ok: false,
        issue: 'unavailable',
        connection: { source: 'wmshare', reason: 'denied' },
      })
    expect(await reader.get(symbol)).toEqual({ ok: false, issue: 'limit', retryAt: at + 60000 })
    expect(transport).toHaveBeenCalledTimes(5)
    for (const r of [
      new Response(JSON.stringify(packet())),
      Response.json(packet(), { status: 201 }),
      Response.json(packet({ extra: 'x'.repeat(128 * 1024) })),
    ])
      expect(await new QuoteReader(async () => r).stockSnapshot(symbol)).toEqual(bad)
  })
})
