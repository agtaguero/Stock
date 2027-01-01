import { afterEach, describe, expect, it, vi } from 'vitest'
import { aShareSymbol, shanghaiStamp } from '@stock/contracts'
import { QuoteReader, readQuote } from '../../apps/desktop/main/quotes'

// Entirely artificial, including dates. CI makes no Internet requests here.
const at = Date.parse('2026-04-16T03:15:00Z')
const ticker = '600000.SH'
const bar = {
  date: '2026-04-16',
  open: '10.1',
  last: '10.2',
  low: '10',
  high: '10.55',
  volume: '712',
  amount: '719120',
  turnover: '0.82',
}
const sample = {
  endpoint: 'quote',
  ok: true,
  data: [bar, { ...bar, date: '2026-04-15', last: '10' }],
}
const reply = (data: unknown = sample) => new Response(JSON.stringify(data))

afterEach(() => vi.useRealTimers())

describe('沪深代码与交易日', () => {
  it('返回交易日和文档口径，保留未知的交易所字段且不采信额外用途或时刻', () => {
    const extra = {
      eventAt: at - 10_000,
      trade_time: 'private',
      status: 'trading',
      prev_close: 1.25,
      scope: 'model',
      canTrade: true,
    }
    const response = readQuote(
      { ...sample, ...extra, data: [{ ...bar, ...extra }, sample.data[1]] },
      ticker,
      at,
      { requestedAt: at - 500, clock: () => at + 2 },
    )
    if (!response.ok) throw Error()
    expect(response.quote.receivedAt).toBe(at)
    expect(response.quote.evidence).toEqual({
      source: 'ashareapi/quote',
      scope: 'personal-display',
      identity: 'request-only',
      basis: 'unadjusted-per-guide',
      requestedAt: at - 500,
      checkedAt: at + 2,
      eventAt: null,
      publishedAt: null,
      referenceClose: null,
      status: 'unknown',
      previousSession: '2026-04-15',
      missingSessions: 0,
    })
    expect(JSON.stringify(response)).not.toMatch(/private|model|canTrade|trading/)
  })
  it.each(['600667.SH', '000001.SZ'])('核实首条或外层是否回显市场和代码 %s', symbol => {
    const qualified = symbol.slice(-2).toLowerCase() + symbol.slice(0, 6)
    expect(readQuote({ ...sample, code: qualified }, symbol, at)).toMatchObject({
      ok: true,
      quote: { evidence: { identity: 'market-and-code' } },
    })
    expect(
      readQuote({ ...sample, data: [{ ...bar, symbol: symbol.slice(0, 6) }] }, symbol, at),
    ).toMatchObject({
      ok: true,
      quote: { evidence: { identity: 'code-only' } },
    })
    expect(
      readQuote({ ...sample, data: [bar, { ...sample.data[1], symbol }] }, symbol, at),
    ).toMatchObject({
      ok: true,
      quote: { evidence: { identity: 'request-only' } },
    })
  })
  it('交易日历核对跨年、春节、工作周末与缺行，不认定个股停牌', () => {
    const now = Date.parse('2028-02-01T04:00:00Z')
    const dates = (...days: string[]) =>
      readQuote(
        {
          ...sample,
          data: days.map(date => ({ ...bar, date })),
        },
        ticker,
        now,
      )
    for (const date of ['2026-02-19', '2026-02-14', '2026-10-01', '2027-02-12', '2028-01-09'])
      expect(dates(date)).toEqual({ ok: false, issue: 'format' })
    expect(dates('2026-02-24', '2026-02-13')).toMatchObject({
      ok: true,
      quote: { evidence: { previousSession: '2026-02-13', missingSessions: 0 } },
    })
    expect(dates('2027-01-04', '2026-12-29')).toMatchObject({
      ok: true,
      quote: { evidence: { previousSession: '2026-12-31', missingSessions: 2, status: 'unknown' } },
    })
    expect(dates('2028-01-10', '2027-12-31')).toMatchObject({
      ok: true,
      quote: { evidence: { previousSession: null, missingSessions: null } },
    })
    expect(dates('2025-01-02', '2024-12-30')).toMatchObject({
      ok: true,
      quote: { evidence: { previousSession: null, missingSessions: null } },
    })
  })
  it('逐月对照已公告的 2025 至 2027 年休市表', () => {
    const months = Array<number>(36).fill(0)
    const now = Date.parse('2028-01-01T04:00:00Z')
    for (let ms = Date.UTC(2025, 0); ms < Date.UTC(2028, 0); ms += 86400000) {
      const day = new Date(ms)
      const date = day.toISOString().slice(0, 10)
      const result = readQuote({ ...sample, data: [{ ...bar, date }] }, ticker, now)
      if (result.ok) months[(day.getUTCFullYear() - 2025) * 12 + day.getUTCMonth()]++
    }
    expect(months).toEqual([
      18, 18, 21, 21, 19, 20, 23, 21, 22, 17, 20, 23, 20, 14, 22, 21, 18, 21, 23, 21, 21, 17, 21, 23, 20,
      14, 23, 21, 18, 21, 22, 22, 21, 16, 22, 23,
    ])
  })
  it('拒绝倒走时钟、无效时间、分以下及丢失精度的报价', () => {
    for (const [start, received, checked] of [
      [at + 1, at, at],
      [at, at, at - 1],
      [at, NaN, at],
      [at, at, Infinity],
    ]) {
      expect(readQuote(sample, ticker, received, { requestedAt: start, clock: () => checked })).toEqual({
        ok: false,
        issue: 'clock',
      })
    }
    for (const last of ['10.011', 10.011, '0.000001', Number.MAX_SAFE_INTEGER]) {
      expect(
        readQuote(
          { ...sample, data: [{ ...bar, open: last, low: last, high: last, last }] },
          ticker,
          at,
        ),
      ).toEqual({ ok: false, issue: 'format' })
    }
    expect(readQuote({ ...sample, data: [{ ...bar, last: '10.2900000' }] }, ticker, at).ok).toBe(true)
  })
  it('只允许受支持的市场，拒绝指数、附带参数和歧义市场', () => {
    for (const input of ['600000', 'sh600000', ' 600000.sh ']) expect(aShareSymbol(input)).toBe(ticker)
    expect(aShareSymbol('000001')).toBe('000001.SZ')
    for (const input of ['001001', '002001', '003001', '300001', '301001'])
      expect(aShareSymbol(input)).toBe(input + '.SZ')
    for (const input of ['601001', '603001', '605001', '688001'])
      expect(aShareSymbol(input)).toBe(input + '.SH')
    for (const input of [
      null,
      600000,
      {},
      'DEMO01',
      'sh000001',
      '000001.SH',
      'sh600000.SH',
      '600000.SZ',
      '510000',
      '600000,000001',
      '600000&key',
      'https://example.org',
      '600\n000',
    ])
      expect(aShareSymbol(input)).toBeNull()
  })
  it('不同系统时区使用同一上海日期，不以接收时间代替行情时间', () => {
    expect(shanghaiStamp(Date.parse('2026-04-15T16:00:00Z'))).toBe('2026-04-16 00:00:00')
    const row = readQuote(
      {
        ...sample,
        stale: true,
        stale_age_s: 600,
        degraded: true,
        retry_after_s: 20,
        reason: 'private',
        extra: 'private',
      },
      ticker,
      at,
    )
    expect(row).toMatchObject({
      ok: true,
      retryAt: at + 20_000,
      quote: { symbol: ticker, receivedAt: at, cacheSeconds: 600, stale: true, degraded: true },
    })
    if (!row.ok) throw Error()
    expect(row.quote.bars[0]).toEqual({
      date: '2026-04-16',
      open: 10.1,
      high: 10.55,
      low: 10,
      last: 10.2,
      lots: 712,
      amount: 719120,
      turnover: 0.82,
    })
    expect(JSON.stringify(row)).not.toContain('private')
  })
  it('缺量与零额分开，异常的可选值不推算', () => {
    expect(
      readQuote({ ...sample, data: [{ ...bar, volume: '', amount: '0', turnover: '—' }] }, ticker, at),
    ).toMatchObject({
      ok: true,
      quote: { bars: [{ lots: null, amount: 0, turnover: null }] },
    })
  })
  it('HTTP 成功时也拒绝空表、未来日期、逆序、重复、交叉标的和坏价格', () => {
    for (const data of [
      null,
      {},
      { ok: false, reason: 'private' },
      { ...sample, data: [] },
      { ...sample, endpoint: 'snapshot' },
      { ...sample, fq: 'qfq' },
      { ...sample, code: 'sz000001' },
      { ...sample, code: 'sh600000', symbol: '000001.SZ' },
      { ...sample, stale: 'false' },
      { ...sample, data: [bar, bar] },
      { ...sample, data: sample.data.slice().reverse() },
      {
        ...sample,
        data: Array.from({ length: 31 }, (_, i) => ({
          ...bar,
          date: shanghaiStamp(at - i * 86400000).slice(0, 10),
        })),
      },
      ...[
        { date: '2026-04-17' },
        { date: '2026-02-30' },
        { date: '2026-4-1' },
        { code: 'sz000001' },
        { symbol: '000001.SZ' },
        { adjustment: 'adjusted' },
        { last: '0' },
        { open: null },
        { low: '10.3' },
        { high: '9' },
        { last: '1.02e1' },
        { open: true },
        { open: Infinity },
      ].map(bad => ({ ...sample, data: [{ ...bar, ...bad }] })),
    ])
      expect(readQuote(data, ticker, at).ok).toBe(false)
  })
})

describe('主窗口按次查询', () => {
  it('收到完整响应后才记录本机接收时间', async () => {
    vi.useFakeTimers({ now: at })
    const response = new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(JSON.stringify(sample)))
          setTimeout(() => controller.close(), 1750)
        },
      }),
    )
    const result = new QuoteReader(async () => response).get(ticker)
    await vi.advanceTimersByTimeAsync(1750)
    expect(await result).toMatchObject({
      ok: true,
      quote: {
        receivedAt: at + 1750,
        evidence: { requestedAt: at, checkedAt: at + 1750, eventAt: null },
      },
    })
  })
  it('只向固定地址发送一个规范化代码，不带令牌和本机资料', async () => {
    vi.useFakeTimers({ now: at })
    const load = vi.fn(async (_url: string, _options: RequestInit) => reply())
    const reader = new QuoteReader(load)
    expect(await reader.get('sh000001')).toMatchObject({ ok: false, issue: 'symbol' })
    expect(load).not.toHaveBeenCalled()
    expect(await reader.get(ticker)).toMatchObject({ ok: true })
    expect(load).toHaveBeenCalledOnce()
    expect(load.mock.calls[0]).toEqual([
      'https://api.ashareapi.com/v1/quote?code=sh600000',
      {
        method: 'GET',
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        signal: expect.any(AbortSignal),
      },
    ])
  })
  it('每分钟最多五次，刷新失败也算在内，且不自动重试', async () => {
    vi.useFakeTimers({ now: at })
    const load = vi.fn(async () => {
      throw Error('private')
    })
    const reader = new QuoteReader(load)
    const unknown = {
      ok: false,
      issue: 'network',
      connection: { source: 'ashareapi', reason: 'before-response' },
    }
    for (let i = 0; i < 5; i++) expect(await reader.get(ticker)).toEqual(unknown)
    expect(await reader.get(ticker)).toEqual({ ok: false, issue: 'limit', retryAt: at + 60_000 })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(load).toHaveBeenCalledTimes(5)
    expect(await reader.get(ticker)).toEqual(unknown)
  })
  it('遵守 HTTP 以及响应体给出的等待时间', async () => {
    vi.useFakeTimers({ now: at })
    const load = vi
      .fn(async () => reply())
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '90' } }))
      .mockResolvedValueOnce(reply({ ...sample, retry_after_s: 12, degraded: true }))
    const reader = new QuoteReader(load)
    expect(await reader.get('000001')).toEqual({ ok: false, issue: 'limit', retryAt: at + 90000 })
    await vi.advanceTimersByTimeAsync(70_000)
    expect((await reader.get(ticker)).ok).toBe(false)
    await vi.advanceTimersByTimeAsync(20_000)
    expect((await reader.get(ticker)).ok).toBe(true)
    expect(await reader.get(ticker)).toEqual({ ok: false, issue: 'limit', retryAt: at + 102_000 })
    expect(load).toHaveBeenCalledTimes(2)
  })
  it('区分取数失败和网络中断，按服务端要求等待且不自行重查', async () => {
    vi.useFakeTimers({ now: at })
    const load = vi
      .fn(async () => reply())
      .mockResolvedValueOnce(reply({ ok: false, data: [], error: 'private', retry_after_s: 20 }))
    const reader = new QuoteReader(load)
    expect(await reader.get(ticker)).toEqual({ ok: false, issue: 'upstream', retryAt: at + 20_000 })
    expect(await reader.get(ticker)).toMatchObject({ ok: false, issue: 'limit' })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(load).toHaveBeenCalledTimes(1)
    expect((await reader.get(ticker)).ok).toBe(true)
    expect(load).toHaveBeenCalledTimes(2)
  })
  it('声明内容过大时直接中止响应流', async () => {
    const cancel = vi.fn()
    const response = new Response(new ReadableStream({ cancel }), {
      headers: { 'content-length': '131073' },
    })
    expect(await new QuoteReader(async () => response).get(ticker)).toEqual({
      ok: false,
      issue: 'format',
    })
    expect(cancel).toHaveBeenCalledOnce()
  })
  it('不会把错误文本、超大内容及错误 JSON 发给渲染进程', async () => {
    for (const response of [
      new Response('private', { status: 503 }),
      new Response('private'),
      new Response(' '.repeat(131073) + JSON.stringify(sample)),
      new Response(JSON.stringify(sample), { headers: { 'content-length': '131073' } }),
      reply({ ok: false, reason: 'private' }),
    ]) {
      const answer = await new QuoteReader(async () => response).get(ticker)
      expect(answer.ok).toBe(false)
      expect(JSON.stringify(answer)).not.toContain('private')
    }
  })
  it('一个请求在途时拒绝叠加，关闭或超时会中止', async () => {
    vi.useFakeTimers({ now: at })
    const reader = new QuoteReader(
      (_url, { signal }) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('aborted')))
        }),
    )
    const first = reader.get(ticker)
    expect(await reader.get(ticker)).toEqual({ ok: false, issue: 'busy' })
    reader.cancel()
    expect(await first).toEqual({ ok: false, issue: 'cancelled' })
    const second = reader.get(ticker)
    await vi.advanceTimersByTimeAsync(12000)
    expect(await second).toEqual({
      ok: false,
      issue: 'timeout',
      connection: { source: 'ashareapi', reason: 'start-timeout' },
    })
  })
  it('在已收到响应头但正文卡住时仍能超时并释放读取器', async () => {
    vi.useFakeTimers({ now: at })
    const cancelled = vi.fn()
    const response = new Response(new ReadableStream({ cancel: cancelled }))
    const reader = new QuoteReader(async () => response)
    const promise = reader.get(ticker)
    await vi.advanceTimersByTimeAsync(12001)
    expect(await promise).toEqual({
      ok: false,
      issue: 'timeout',
      connection: { source: 'ashareapi', reason: 'read-timeout' },
    })
    expect(cancelled).toHaveBeenCalledOnce()
    expect(response.body?.locked).toBe(false)
  })
  it('降级时遵守等待时间较长的 HTTP 日期并避免重复查询', async () => {
    vi.useFakeTimers({ now: at })
    const date = new Date(at + 90000).toUTCString()
    const response = new Response(JSON.stringify({ ...sample, degraded: true, retry_after_s: 5 }), {
      headers: { 'retry-after': date },
    })
    const reader = new QuoteReader(async () => response)
    expect(await reader.get(ticker)).toMatchObject({ ok: true, retryAt: at + 90000 })
    expect(await reader.get(ticker)).toEqual({ ok: false, issue: 'limit', retryAt: at + 90000 })
  })
})
