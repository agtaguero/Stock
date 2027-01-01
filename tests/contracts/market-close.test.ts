import { afterEach, describe, expect, it, vi } from 'vitest'
import { QuoteReader, readMarketClose } from '../../apps/desktop/main/quotes'
import { checkClose, updateIssue } from '../../apps/desktop/renderer/quotes/closing'
import type { DailyHistory } from '@stock/contracts'

const t = Date.parse('2027-01-01T00:08:00Z')
const header = '> 数据日期 `2026-12-31`（请求日期 2027-01-01，后退至数据日期） · 指标 23 个'
const row = (指标: string, v: string) => ({ 指标, 上证指数: v, 深证成指: v, 创业板指: v })
const points = [
  row('最低', '1000.0000'),
  row('最高', '1010.0100'),
  row('收盘', '1001.0118'),
  row('涨跌幅', '-1.5'),
]
const count = (指标: string, 数值: string) => ({ 指标, 数值 })
const distribution = [
  ...[
    ['', '1000'],
    ['上涨', '450'],
    ['平盘', '40'],
    ['下跌', '510'],
    ['涨停', '100'],
    ['跌停', '1'],
  ].map(([k, v]) => count('A股' + k + '股票数', v)),
  ...[
    ['上涨', '45'],
    ['下跌', '51.00'],
    ['涨停', '10.0'],
    ['跌停', '0.10'],
  ].map(([k, v]) => count('A股' + k + '股票比例(%)', v)),
]
const base = {
  ok: true,
  endpoint: 'market-overview',
  data: '## 随机标题\n' + header + '\n<script>private</script>',
  source: 'private',
}
function prices(rows = points, turnover = '12345.123456') {
  return {
    ...base,
    structured: rows,
    tables: [rows.map(r => ({ ...r })).reverse(), [count('两市成交额(亿)', turnover)]],
  }
}
function counts(rows = distribution) {
  return { ...base, structured: rows, tables: [rows.map(r => ({ ...r })).reverse()] }
}
function read(data: unknown, kind: 'trade' | 'updown' = 'trade') {
  return readMarketClose(data, kind, t, { requestedAt: t - 1000, clock: () => t + 1 })
}

afterEach(() => vi.useRealTimers())
describe('同日历史点位只作离线核对', () => {
  const reply = read(prices())
  if (!reply.ok || reply.market.kind !== 'trade') throw Error('fixture')
  const trade = reply.market
  const index = {
    source: 'tickflow-free/klines',
    symbol: '000001.SH',
    kind: 'index',
    identity: 'request-only',
    scope: 'personal-display',
    basis: 'unadjusted-per-request',
    stale: false,
    degraded: false,
    cacheSeconds: null,
    requestedAt: t - 5000,
    receivedAt: t - 4000,
    checkedAt: t - 3000,
    bars: [{ date: '2026-12-31', open: 1001, high: 1010.01, low: 999.998, last: 1001.012 }],
  } as const satisfies DailyHistory
  const now = t + 500
  it('末位、方向和补零分别核对，不把个股 000001 当上证指数', () => {
    const equity = { ...index, symbol: '000001', kind: 'stock' } as const
    expect(checkClose(trade, [equity], now)).toContain('指数对照')
    expect(checkClose(trade, [equity, index], now)).toMatchObject({
      symbol: '000001.SH',
      name: '上证指数',
      period: '2026-12-31',
      different: 2,
      rows: [
        { key: '收盘', left: '1001.0118', right: '1001.012', delta: '-0.0002' },
        { key: '最高', left: '1010.0100', right: '1010.010', delta: '0.0000' },
        { key: '最低', left: '1000.0000', right: '999.998', delta: '+0.0020' },
      ],
    })
  })
  it('只认对应的指数和同一天，不能拿相邻日代替', () => {
    const alt = { ...index, symbol: '399006.SZ' } as const
    const info = {
      ...trade,
      indices: trade.indices.map((v, i) => (i === 2 ? { ...v, close: '1001.012' } : v)),
    }
    expect(checkClose(info, [alt], now)).toMatchObject({ name: '创业板指', different: 1 })
    expect(checkClose({ ...info, indices: info.indices.slice(0, 2) }, [alt], now)).toContain(
      '没有对应指数',
    )
    expect(checkClose({ ...trade, sessionDate: '2026-12-30' }, [index], now)).toContain('没有可对照')
  })
  it('上海跨日时两次请求发起日都要晚于数据日', () => {
    const midnight = Date.parse('2026-12-31T16:00:00Z')
    expect(checkClose({ ...trade, requestedAt: midnight - 1 }, [index], now)).toContain('请求发起日')
    expect(checkClose(trade, [{ ...index, requestedAt: midnight - 1 }], now)).toContain('请求发起日')
    expect(
      checkClose({ ...trade, requestedAt: midnight }, [{ ...index, requestedAt: midnight }], now),
    ).toMatchObject({ different: 2 })
  })
  it('服务质量或本机时钟有问题时不计算差额', () => {
    expect(checkClose({ ...trade, stale: true }, [index], now)).toContain('暂停')
    expect(checkClose(trade, [{ ...index, degraded: true }], now)).toContain('暂停')
    expect(checkClose(trade, [index], t)).toContain('时钟')
    expect(checkClose(trade, [{ ...index, receivedAt: t }], now)).toContain('时钟')
  })
  it('保留较新和同日依据更充分的记录，允许另一个口径有不同日期', () => {
    const next = { ...trade, requestedAt: t + 1, receivedAt: t + 3, checkedAt: t + 4 }
    expect(updateIssue([trade], trade)).toContain('时钟')
    expect(updateIssue([trade], next)).toBe('')
    expect(updateIssue([trade], { ...next, sessionDate: '2026-12-30' })).toContain('早于')
    expect(updateIssue([trade], { ...next, serviceDay: '2026-12-31' })).toContain('早于')
    for (const v of [{ stale: true }, { degraded: true }, { serviceDay: null }])
      expect(updateIssue([trade], { ...next, ...v })).toContain('变差')
    const reply = read(counts(), 'updown')
    if (!reply.ok) throw Error()
    expect(
      updateIssue([trade], {
        ...reply.market,
        sessionDate: '2026-12-30',
        requestedAt: t + 1,
        receivedAt: t + 4,
        checkedAt: t + 5,
      }),
    ).toBe('')
  })
})
describe('只接受带日期声明和可核单位的收盘汇总', () => {
  it('request label, local receipt and declared session stay separate, no external text', () => {
    const result = read({ ...prices(), stale: true, degraded: true, stale_age_s: '520' })
    expect(result.ok).toBe(true)
    if (!result.ok || result.market.kind !== 'trade') throw Error()
    expect(result.market).toEqual({
      source: 'ashareapi/market-overview',
      scope: 'personal-display',
      sessionDate: '2026-12-31',
      serviceDay: '2027-01-01',
      eventAt: null,
      kind: 'trade',
      requestedAt: t - 1000,
      receivedAt: t,
      checkedAt: t + 1,
      stale: true,
      cacheSeconds: 520,
      degraded: true,
      turnoverYi: '12345.123456',
      indices: ['上证指数', '深证成指', '创业板指'].map(name => ({
        name,
        low: '1000.0000',
        high: '1010.0100',
        close: '1001.0118',
      })),
    })
    expect(read({ ...prices(), data: '> 数据日期 `2026-12-30`' })).toMatchObject({
      ok: true,
      market: { sessionDate: '2026-12-30', serviceDay: null },
    })
  })
  it('total counts use their own scope and never imply suspensions', () => {
    const r = read(counts(), 'updown')
    expect(r).toMatchObject({
      ok: true,
      market: { total: 1000, up: 450, flat: 40, down: 510, limitUp: 100, limitDown: 1, eventAt: null },
    })
    expect(JSON.stringify(r)).not.toMatch(/private|script|suspended|markdown/i)
    const balanced = [
      count('A股股票数', '3'),
      count('A股上涨股票数', '1'),
      count('A股下跌股票数', '2'),
      count('A股平盘股票数', '0'),
      count('A股涨停股票数', '1'),
      count('A股跌停股票数', '0'),
      count('A股上涨股票比例(%)', '33.33'),
      count('A股下跌股票比例(%)', '66.67'),
      count('A股涨停股票比例(%)', '33.33'),
      count('A股跌停股票比例(%)', '0'),
    ]
    expect(read(counts(balanced), 'updown').ok).toBe(true)
  })
  it.each([
    null,
    '',
    header + '\n' + header,
    header + ' extra',
    '> 请求日期 `2026-12-31`',
    '> 数据日期 2026-12-31',
    '> 数据日期 `2026-02-30`',
    '> 数据日期 `2026-12-27`',
    '> 数据日期 `2027-01-01`',
    '> 数据日期 `2028-01-03`',
    header.replace('2027-01-01', '2026-12-29'),
    header.replace('2027-01-01', '2027-01-04'),
    header.replace('请求日期', '生成日期'),
  ])('不将其他日期、说明或错误日历当数据日 %#', data => {
    expect(read({ ...prices(), data }).ok).toBe(false)
  })
  it.each([
    { date: '2026-12-30' },
    { request_date: '2027-01-02' },
    { ok: 1 },
    { type: 'updown' },
    { stale: 'true' },
    { degraded: 1 },
    { endpoint: 'changedist' },
    { structured: undefined },
    { tables: [] },
    { tables: [points] },
    { tables: [points, [count('两市成交额(元)', '32000')]] },
    { tables: [points, [count('两市成交额(亿)', '1')], [{}]] },
    { structured: [...points, row('收盘', '1001.0118')] },
  ])('拒绝冲突声明或表结构 %#', bad => {
    expect(read({ ...prices(), ...bad })).toEqual({ ok: false, issue: 'format' })
  })
  it.each(['-1', '0', ' 1', '1e5', '1亿', '1,234', '000', 'NaN', '1000000000', '1.000000001'])(
    '成交额不得猜单位或精度 %s',
    v => {
      expect(read(prices(points, v)).ok).toBe(false)
    },
  )
  it.each(['1000.12345', '1000.1元', '1011', '0', '999.9999', '1000e0', ''])(
    '三只指数逐只验证范围和位数 %s',
    v => {
      const changed = points.map(r => (r.指标 === '收盘' ? { ...r, 深证成指: v } : r))
      expect(read(prices(changed)).ok).toBe(false)
    },
  )
  it.each([
    [0, '999'],
    [1, '451'],
    [2, ''],
    [3, '0.3'],
    [4, '499'],
    [5, '511'],
    [6, '45%'],
    [7, '51.02'],
    [8, '10e0'],
    [9, '-0.1'],
  ] as const)('家数与占比逐项核对 %s', (index, v) => {
    expect(
      read(counts(distribution.map((r, i) => (i === index ? { ...r, 数值: v } : r))), 'updown').ok,
    ).toBe(false)
  })
  it('same label with conflicting values across primary copies, wrong kind and invalid receipt clocks', () => {
    const r = prices()
    r.structured = r.structured.map(p => (p.指标 === '收盘' ? { ...p, 上证指数: '1002.0011' } : p))
    expect(read(r).ok).toBe(false)
    expect(read(prices(), 'updown').ok).toBe(false)
    expect(read(counts()).ok).toBe(false)
    expect(readMarketClose(prices(), 'trade', t, { requestedAt: t + 1, clock: () => t + 2 })).toEqual({
      ok: false,
      issue: 'clock',
    })
    expect(readMarketClose(prices(), 'trade', t, { requestedAt: t - 1, clock: () => t - 1 })).toEqual({
      ok: false,
      issue: 'clock',
    })
    const midnight = Date.parse('2026-12-31T16:00:00Z')
    expect(
      readMarketClose(prices(), 'trade', midnight, {
        requestedAt: midnight - 1,
        clock: () => midnight + 1,
      }).ok,
    ).toBe(false)
  })
  it('固定分路查询、跨入口冷却和错误均无自动重试', async () => {
    vi.useFakeTimers({ now: t })
    const request = vi.fn(async (url: string, _init: RequestInit) =>
      Response.json(url.endsWith('trade') ? prices() : { ...counts(), retry_after_s: 8 }),
    )
    const client = new QuoteReader(request)
    for (const bad of [null, '', [], ['trade'], 'close', '/trade', 'trade&code=xyz', {}])
      expect((await client.marketClose(bad)).ok).toBe(false)
    expect((await client.marketClose('trade')).ok).toBe(true)
    expect((await client.marketClose('updown')).ok).toBe(true)
    expect(await client.get('600667')).toEqual({ ok: false, issue: 'limit', retryAt: t + 8000 })
    expect(request.mock.calls.map(([u]) => u)).toEqual(
      ['trade', 'updown'].map(k => 'https://api.ashareapi.com/v1/market-overview?type=' + k),
    )
    expect(request.mock.calls[0][1]).toEqual({
      method: 'GET',
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal: expect.any(AbortSignal),
    })
  })
  it('面对未完成或上游失败保留拒绝原因，市场汇总与单股共用取消', async () => {
    vi.useFakeTimers({ now: t })
    const client = new QuoteReader(
      async (_url, init) =>
        new Promise<Response>((_, reject) =>
          init.signal?.addEventListener('abort', () => reject(Error())),
        ),
    )
    const busy = client.marketClose('updown')
    expect(await client.breadth()).toEqual({ ok: false, issue: 'busy' })
    client.cancel()
    expect(await busy).toEqual({ ok: false, issue: 'cancelled' })
    expect(read({ ok: false, retry_after_s: 30 })).toEqual({
      ok: false,
      issue: 'upstream',
      retryAt: t + 30000,
    })
  })
})
