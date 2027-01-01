import { afterEach, describe, expect, it, vi } from 'vitest'
import { QuoteReader } from '../../apps/desktop/main/quotes'
import { readDayFile } from '../../apps/desktop/main/dayReference'
import { connectionMessage } from '../../apps/desktop/renderer/quotes/connection'

const at = Date.parse('2026-10-20T03:20:00Z')
const symbol = '600000.SH'
const query = { symbol, file: 'origin' } as const
const key = '/daily_kline/origin/' + symbol + '.csv'
const fileURL = 'https://money-tree-data.eyunzhu.com' + key + '?sample=fiction'
const ticket = (url = fileURL, life = 60, now = at) =>
  JSON.stringify({
    code: 0,
    data: { url, expires_at: Math.floor(now / 1000) + life, expires_in: life, cached: false },
  })
const head = 'symbol,trade_date,open,high,low,close,pre_close,change,pct_chg,vol,amount'
const row = '600000.SH,20261019,12,13,10,11,10.1000,0.9,8.9109,1900,14'
const csv = [head, row].join('\n')
const factorHead = 'symbol,trade_date,adj_factor'
const factor = '600000.SH,20261019,1.034'
const parse = (data: unknown, kind: 'origin' | 'factor' = 'origin', received = at) =>
  readDayFile(
    data,
    { symbol, file: kind },
    received,
    { requestedAt: at, clock: () => received + 10 },
    new AbortController().signal,
  )
afterEach(() => vi.useRealTimers())

describe('个人手查日线昨收与因子', () => {
  it('保留旧行异常和空缺，隔开今天，日期倒序显示，不从收盘或涨跌额补值', async () => {
    const h = await parse(
      '\uFEFF' +
        [
          head,
          row.replace('20261019', '19920803').replace(',12,', ',14,'),
          row.replace('20261019', '20241231'),
          row.replace('20261019', '20261016').replace('10.1000', ''),
          row.replace('20261019', '20261017'),
          row,
          row.replace('20261019', '20261020'),
        ].join('\r\n') +
        '\r\n',
    )
    expect(h).toMatchObject({
      ok: true,
      history: {
        rows: 6,
        file: 'origin',
        earlier: 1,
        today: 1,
        rejected: 2,
        source: 'moneytree',
        sample: { date: '1992-08-03', line: 2, issue: 'price' },
        requestedAt: at,
        receivedAt: at,
        checkedAt: at + 10,
        days: [
          { date: '2026-10-19', prior: 101000, close: 110000, low: 100000, open: 120000, high: 130000 },
          { date: '2026-10-16', prior: null },
        ],
      },
    })
  })
  it('跨上海午夜仍只看请求之前已过的日期', async () => {
    const b = await parse(
      csv + '\n' + row.replace('20261019', '20261020') + '\n' + row.replace('20261019', '20261021'),
      'origin',
      at + 86400000,
    )
    expect(b).toMatchObject({ ok: true, history: { today: 2, days: [{ date: '2026-10-19' }] } })
  })
  it('因子和原价严格分离，保留小数文本，零或精度越界不参与', async () => {
    const data = [
      factorHead,
      factor,
      factor.replace('20261019', '20261016').replace('1.034', '0'),
      factor.replace('20261019', '20261015').replace('1.034', '1.1234567890123'),
    ].join('\n')
    expect(await parse(data, 'factor')).toMatchObject({
      ok: true,
      history: {
        days: [{ factor: '1.034', date: '2026-10-19' }],
        rejected: 2,
        earlier: 0,
        sample: { line: 3, issue: 'factor' },
      },
    })
    expect(await parse(csv, 'factor')).toEqual({ ok: false, issue: 'format' })
    expect(await parse(data)).toEqual({ ok: false, issue: 'format' })
  })
  it('畸形列、同日重复、反向、未来和证券混入拒收整份', async () => {
    const earlier = row.replace('20261019', '20261015')
    for (const bad of [
      null,
      {},
      'x'.repeat(4194305),
      head + '\n'.repeat(20002),
      csv + '\n\n',
      csv + '\n' + row,
      csv.replace('20261019', '20261021'),
      csv.replace('20261019', '20260230'),
      csv.replace('600000', '000001'),
      csv + '\n' + earlier + '\n' + row.replace('20261019', '20261016'),
      csv.replace(',change', ',extra,change'),
      csv + ',',
      csv.replace(',11,', ',11\r,'),
      csv.replace(',11,', ',=2+9,'),
      csv.replace(',12,', ',\u000012,'),
    ]) {
      expect(await parse(bad)).toEqual({ ok: false, issue: 'format' })
    }
  })
  it('无可用记录、非法价格、缺失分母、负数、数值精度和回拨分开处理', async () => {
    for (const s of [
      head,
      csv.replace(',11,', ',1,'),
      csv.replace('10.1000', '-3'),
      csv.replace(',10.1000,', ',0,'),
      csv.replace(',11,', ',11.00001,'),
      csv.replace('20261019', '20261020'),
    ]) {
      expect(await parse(s)).toEqual({ ok: false, issue: 'empty' })
    }
    expect(await parse(csv.replace(',11,', ',11.111100,'))).toMatchObject({
      ok: true,
      history: { days: [{ close: 111111 }] },
    })
    expect(await parse(csv, 'origin', at - 1)).toEqual({ ok: false, issue: 'clock' })
  })
  it('每个动作只取一次临时地址和一份同股文件，响应不带地址', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(at)
    const request = vi.fn(async (url: string, init: RequestInit) => {
      expect(init).toMatchObject({
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        method: 'GET',
      })
      return new Response(url === fileURL ? csv : ticket())
    })
    const reader = new QuoteReader(request)
    const result = await reader.dayReference(query)
    expect(result.ok).toBe(true)
    expect(request.mock.calls.map(a => a[0])).toEqual([
      'https://money-tree.eyunzhu.com' + key + '?response=json',
      fileURL,
    ])
    expect(request.mock.calls[0][1].signal).toBe(request.mock.calls[1][1].signal)
    expect(JSON.stringify(result)).not.toMatch(/fiction|https|20261019|600000.SH,/)
    for (const bad of [
      null,
      symbol,
      { ...query, extra: true },
      { ...query, file: 'qfq' },
      { symbol: '600000', file: 'origin' },
      { ...query, symbol: '000001.SH' },
      Object.create(query),
    ]) {
      expect(await reader.dayReference(bad)).toEqual({ ok: false, issue: 'symbol' })
    }
    expect(request).toHaveBeenCalledTimes(2)
  })
  it('因子文件的路径独立，两次响应沿用同一个限额', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(at)
    const path = '/adj_factor/stock/600000.SH.csv'
    const link = fileURL.replace(key, path)
    const get = vi.fn(
      async (url: string) => new Response(url === link ? factorHead + '\n' + factor : ticket(link)),
    )
    const reader = new QuoteReader(get)
    for (let i = 0; i < 5; i++)
      expect((await reader.dayReference({ ...query, file: 'factor' })).ok).toBe(true)
    expect(get.mock.calls.slice(0, 2).map(r => r[0])).toEqual([
      'https://money-tree.eyunzhu.com' + path + '?response=json',
      link,
    ])
    expect(get).toHaveBeenCalledTimes(10)
    expect(await reader.reference(symbol)).toMatchObject({
      ok: false,
      issue: 'limit',
      retryAt: at + 60000,
    })
  })
  it('每小时 50 次、每天 200 次按实际请求滚动，其他来源继续共用分钟上限', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const request = vi.fn(async () => new Response('no'))
    const reader = new QuoteReader(request)
    for (let i = 0; i < 4; i++) {
      const start = at + i * 3600000
      for (let n = 0; n < 50; n++) {
        vi.setSystemTime(start + Math.floor(n / 5) * 60000)
        expect(await reader.dayReference(query)).toEqual({ ok: false, issue: 'format' })
      }
      vi.setSystemTime(start + 600000)
      expect(await reader.dayReference(query)).toEqual({
        ok: false,
        issue: 'limit',
        retryAt: i === 3 ? at + 86400000 : start + 3600000,
      })
      expect(await reader.reference(symbol)).toEqual({ ok: false, issue: 'format' })
    }
    expect(request).toHaveBeenCalledTimes(204)
    vi.setSystemTime(at + 86400000)
    expect(await reader.dayReference(query)).toEqual({ ok: false, issue: 'format' })
  })
  it('临时地址超时、非固定站点、不同路径与跳转均停止，错误不附正文', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(at)
    for (const reply of [
      ticket(fileURL, 0),
      '{}',
      ticket().replace('"code":0', '"code":500'),
      ticket().replace('"expires_in":60', '"expires_in":null'),
      ticket().replace('"expires_at"', '"x"'),
      ticket('http:' + fileURL.slice(6)),
      ticket(fileURL.replace('money-tree-data.', 'www.')),
      ticket(fileURL.replace('600000', '600001')),
      ticket(fileURL + '#test'),
      ticket(fileURL.split('?')[0]),
      ticket(fileURL + 'X'.repeat(5000)),
      ' '.repeat(13000),
      ticket(fileURL + '\n'),
    ]) {
      const get = vi.fn(async () => new Response(reply))
      const r = await new QuoteReader(get).dayReference(query)
      expect(r).toEqual({ ok: false, issue: 'format' })
      expect(get).toHaveBeenCalledTimes(1)
    }
    for (const step of [1, 2]) {
      let n = 0
      const reader = new QuoteReader(async () =>
        ++n === step ? Response.redirect('https://example.test/') : new Response(ticket()),
      )
      expect(await reader.dayReference(query)).toEqual({ ok: false, issue: 'unavailable' })
      expect(n).toBe(step)
    }
  })
  it('两步共享取消和限时，二次下载失败不回退，不记录临时地址', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(at)
    let r = new QuoteReader(async url =>
      url === fileURL ? Promise.reject(Error(fileURL)) : new Response(ticket()),
    )
    const error = await r.dayReference(query)
    expect(error).toEqual({
      ok: false,
      issue: 'network',
      connection: { source: 'moneytree', reason: 'before-response' },
    })
    expect(!error.ok && connectionMessage(error, '')).toContain('发财树')
    let ready: () => void
    const inFlight = new Promise<void>(resolve => {
      ready = resolve
    })
    r = new QuoteReader(async (url, o) => {
      if (url !== fileURL) return new Response(ticket())
      ready()
      return await new Promise<Response>((_, reject) =>
        o.signal?.addEventListener('abort', () => reject(new Error(fileURL))),
      )
    })
    const task = r.dayReference(query)
    await inFlight
    expect(await r.get(symbol)).toMatchObject({ issue: 'busy' })
    r.cancel()
    expect(await task).toEqual({ ok: false, issue: 'cancelled' })
  })
  it('遵守任一步骤的限流，禁止重取', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(at)
    for (const step of [1, 2]) {
      let n = 0
      const r = new QuoteReader(async () =>
        ++n === step
          ? new Response('unused', { status: 429, headers: { 'Retry-After': '70' } })
          : new Response(ticket()),
      )
      expect(await r.dayReference(query)).toEqual({ ok: false, issue: 'limit', retryAt: at + 70000 })
      expect(n).toBe(step)
    }
  })
})
