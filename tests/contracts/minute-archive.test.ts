import { afterEach, describe, expect, it, vi } from 'vitest'
import { closedMinuteDate } from '@stock/contracts'
import { QuoteReader } from '../../apps/desktop/main/quotes'
import { readMinutes } from '../../apps/desktop/main/minuteArchive'
import { connectionMessage } from '../../apps/desktop/renderer/quotes/connection'

const symbol = '600000.SH'
const date = '2026-12-30'
const query = { symbol, date }
const at = Date.parse('2026-12-30T16:00:00Z')
function row(slot: number) {
  const n = slot < 120 ? 570 + slot : 780 + slot - 120
  const t = String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0')
  return {
    t,
    hm: t.replace(':', ''),
    quality: 'sampled',
    open: 11.01,
    high: 12.99,
    low: 9,
    close: 11.12,
    amount: (10013 + slot * 11300) / 100,
    volume: slot + 1,
    extra: 'do not forward',
  }
}
const minutes = Array.from({ length: 241 }, (_, i) => row(i))
const make = (bars: unknown[] = minutes, changes: object = {}) => ({
  success: true,
  data: {
    result: { trading_day: date, updated_at: date + ' 15:10:10', bar_n: bars.length, bars, ...changes },
  },
  extra: 'do not forward',
})
const parse = (d: unknown, receivedAt = at, checkedAt = at) =>
  readMinutes(d, query, receivedAt, { requestedAt: at, clock: () => checkedAt })
const response = (body: unknown = make()) => Response.json(body)
const bad = { ok: false, issue: 'format' }
afterEach(() => vi.useRealTimers())

describe('单日盘后分钟', () => {
  it('上海午夜前排除当日，边界含第 120 天，节假日和无效日期不会发出', () => {
    expect(closedMinuteDate(date, at - 1)).toBe(false)
    expect(closedMinuteDate(date, at)).toBe(true)
    expect(closedMinuteDate(date, at + 119 * 86400000)).toBe(true)
    expect(closedMinuteDate(date, at + 120 * 86400000)).toBe(false)
    for (const now of [-1, 0, Infinity, NaN, Date.UTC(10000, 0, 1)])
      expect(closedMinuteDate(date, now)).toBe(false)
    expect(closedMinuteDate('2026-02-29', Date.parse('2026-03-02'))).toBe(false)
    expect(closedMinuteDate('2026-12-26', at)).toBe(false)
  })
  it('只向一个固定地址发出单股单日读取，截断、格式、身份凭据和额外参数一律拒绝', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(at)
    const transport = vi.fn(async (_url: string, _init: RequestInit) => response())
    const reader = new QuoteReader(transport)
    for (const input of [
      undefined,
      null,
      [],
      17,
      '600000',
      {},
      Object.create(query),
      { ...query, expr: 'close' },
      { ...query, body: '' },
      { symbol: undefined, date },
      { symbol: '600000.sz', date },
      { symbol: '000001.SH', date },
      { symbol: '600000.SH\n', date },
      { symbol: '600000', date },
      ...[
        '2026-10-01',
        date + '\n',
        date + '"',
        '2026-12-31',
        '2026-12-32',
        '2026-12-26',
        '2026-01-01',
        '2026-1-1',
        null,
      ].map(d => ({ symbol, date: d })),
    ]) {
      expect(await reader.minuteArchive(input)).toMatchObject({ ok: false, issue: 'symbol' })
    }
    expect(transport).not.toHaveBeenCalled()
    expect((await reader.minuteArchive(query)).ok).toBe(true)
    expect(transport).toHaveBeenCalledTimes(1)
    const [url, init] = transport.mock.calls[0]
    expect(url).toBe('https://api.winmale.com/v1/analysis/xs/eval')
    expect(init).toMatchObject({
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    })
    expect(init.headers).toEqual({ Accept: 'application/json', 'Content-Type': 'application/json' })
    expect(JSON.parse(String(init.body))).toEqual({
      symbol: '600000',
      market: 'cn',
      script_files: {},
      mode: 'call',
      args: { 'print.plain': true },
      xs_lines: ['return kline.query_min_bars("600000", "2026-12-30")'],
    })
  })
  it('逐格保留交易日时间、分钟档位和整数单位，不复制服务器文字', () => {
    const r = parse(make())
    expect(r.ok).toBe(true)
    if (!r.ok) throw Error()
    expect(r.archive).toMatchObject({
      source: 'wmshare/min_bars',
      identity: 'request-only',
      symbol,
      date,
    })
    expect(r.archive.bars).toHaveLength(241)
    expect(r.archive.bars.map(b => b.slot)).toEqual(minutes.map((_, i) => i))
    expect(r.archive.bars[119]).toEqual({
      slot: 119,
      spread: { openFen: 1101, lowFen: 900, highFen: 1299 },
      closeFen: 1112,
      quality: 'sampled',
      shares: 12000,
      amountFen: 1354713,
    })
    expect(JSON.stringify(r)).not.toContain('do not forward')
    const old = {
      ...row(1),
      open: null,
      high: null,
      low: null,
      quality: undefined,
      volume: 12.13,
      amount: 0,
    }
    expect(parse(make([old], { symbol: '600000', market: 'cn' }))).toMatchObject({
      ok: true,
      archive: {
        identity: 'echoed',
        bars: [
          {
            spread: null,
            quality: 'unknown',
            slot: 1,
            shares: 1213,
            amountFen: 0,
          },
        ],
      },
    })
    const all = ['repaired', 'exact', 'sealed', 'unverified HTML']
    expect(parse(make(all.map((quality, i) => ({ ...row(i), quality }))))).toMatchObject({
      ok: true,
      archive: {
        bars: [
          { quality: 'repaired' },
          { quality: 'exact' },
          { quality: 'sealed' },
          { quality: 'unknown' },
        ],
      },
    })
  })
  it('拒绝矛盾的日、时、市场、口径、声明行数，承认有缺行，保留累计回退', () => {
    const b = row(1)
    for (const props of [
      { t: '09:31 ', hm: '0931' },
      { hm: '0932' },
      { t: '10:61', hm: '1061' },
      { t: '11:30', hm: '1130' },
      { t: '12:59', hm: '1259' },
      { t: '09:29', hm: '0929' },
      { t: '15:01', hm: '1501' },
      { quality: 'sampled', open: null },
      { low: 12 },
      { high: 10 },
      { close: NaN },
      { close: '1' },
      { open: 1.234 },
      { volume: -1 },
      { volume: 1.001 },
      { amount: 2e12 },
      { amount: Infinity },
      { symbol: '000001.SZ' },
      { code: 7 },
      { market: 'hk' },
      { trading_day: '2026-12-31' },
      { adjust: 'front' },
    ]) {
      expect(parse(make([{ ...b, ...props }]))).toEqual(bad)
    }
    for (const source of [
      { market: 'sh' },
      { symbol: '600000.SZ' },
      { sym: '600002' },
      { trading_day: '2026-12-29' },
      { bar_n: 2 },
      { bar_n: '1' },
      { updated_at: date + ' 25:11:11' },
      { updated_at: 'test' },
    ])
      expect(parse(make([b], source))).toEqual(bad)
    for (const d of [
      null,
      [],
      {},
      make([b, b]),
      make([b, row(0)]),
      make([...minutes, b]),
      make([null]),
      { ...make(), symbol: '600001' },
    ])
      expect(parse(d)).toEqual(bad)
    expect(parse(make([b, { ...row(240), amount: 0 }])).ok).toBe(true)
    expect(parse(make([]))).toEqual({ ok: false, issue: 'empty' })
    expect(parse({ success: true, data: { result: [] } })).toEqual({ ok: false, issue: 'empty' })
    for (const [r, c] of [
      [at - 1, at],
      [at + 1, at],
      [at, NaN],
    ])
      expect(parse(make(), r, c)).toEqual({ ok: false, issue: 'clock' })
  })
  it('共用限流和取消，不自动重试，失败不带原文', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(at)
    const denied = new QuoteReader(async () => new Response('private', { status: 403 }))
    const r = await denied.minuteArchive(query)
    if (r.ok) throw Error()
    expect(r.connection?.source).toBe('wmshare')
    expect(connectionMessage(r, '')).toContain('赢麻了开放平台')
    expect(JSON.stringify(r)).not.toContain('private')
    const limited = new QuoteReader(async () => new Response('', { status: 429 }))
    expect(await limited.minuteArchive(query)).toMatchObject({ issue: 'limit', retryAt: at + 60000 })
    expect(await limited.get(symbol)).toMatchObject({ issue: 'limit' })
    const active = new QuoteReader(
      (_url, init) =>
        new Promise((_resolve, reject) =>
          init.signal?.addEventListener('abort', () => reject(Error('secret'))),
        ),
    )
    const waiting = active.minuteArchive(query)
    expect(await active.get(symbol)).toMatchObject({ issue: 'busy' })
    active.cancel()
    expect(await waiting).toEqual({ ok: false, issue: 'cancelled' })
    const timer = active.minuteArchive(query)
    await vi.advanceTimersByTimeAsync(12100)
    expect(await timer).toMatchObject({ issue: 'timeout' })
    for (const value of [
      new Response(JSON.stringify(make())),
      response({ long: ' '.repeat(512 * 1024) }),
      new Response('half', { status: 206, headers: { 'Content-Type': 'application/json' } }),
    ])
      expect(await new QuoteReader(async () => value).minuteArchive(query)).toEqual(bad)
    expect(
      await new QuoteReader(async () => response({ success: false, error: 'secret' })).minuteArchive(
        query,
      ),
    ).toEqual({ ok: false, issue: 'upstream' })
  })
})
