import { describe, expect, it } from 'vitest'
import { quoteSession, type DailyHistory } from '@stock/contracts'
import { buckets, pageBounds, type Step } from '../../apps/desktop/renderer/quotes/candles'

const day = 86_400_000
function sessions(first: string, last: string) {
  const days = []
  for (let ms = Date.parse(first); ms <= Date.parse(last); ms += day) {
    const d = new Date(ms).toISOString().slice(0, 10)
    if (quoteSession(d) === true) days.push(d)
  }
  return days
}
const june = sessions('2026-06-01', '2026-06-30')
function fixture(dates: string[] = june, before = '2026-07-01', index = false): DailyHistory {
  const at = Date.parse(before + 'T00:00:00+08:00')
  const bars = dates
    .map((date, i) => ({
      date,
      open: 10 + i,
      high: 15 + i + (i === 1 ? 100 : 0),
      low: i === 3 ? 1 : 8 + i,
      last: 12 + i,
    }))
    .reverse()
  return {
    ...(index
      ? ({ kind: 'index', symbol: '000001.SH' } as const)
      : ({ kind: 'stock', symbol: '000001.SZ' } as const)),
    basis: 'unadjusted-per-request',
    scope: 'personal-display',
    source: 'tickflow-free/klines',
    requestedAt: at,
    receivedAt: at + 1000,
    checkedAt: at + 1001,
    stale: false,
    degraded: false,
    cacheSeconds: null,
    identity: 'market-and-code',
    bars,
  }
}

describe('个人历史日周月 K 线', () => {
  it('只聚合完整的自然周期，按第一日开盘、末日收盘、区间最高和最低取值', () => {
    const q = fixture()
    const baseline = structuredClone(q)
    const w = buckets(q, undefined, 'week')
    expect(w.bins[0]).toMatchObject({
      start: '2026-06-01',
      end: '2026-06-07',
      openDays: 5,
      prices: { open: 10, high: 116, low: 1, last: 16 },
    })
    expect(w.bins[2]).toMatchObject({ openDays: 4, observed: 4, missing: [], pending: 0 })
    expect(w.bins.at(-1)).toMatchObject({ pending: 3, prices: null, observed: 2 })
    expect(w.drawn).toBe(4)
    const m = buckets(q, undefined, 'month')
    expect(m.bins).toHaveLength(1)
    expect(m.bins[0]).toMatchObject({
      start: '2026-06-01',
      end: '2026-06-30',
      observed: 21,
      openDays: 21,
      prices: { open: 10, high: 116, low: 1, last: 32 },
    })
    expect(q).toEqual(baseline)
  })
  it('期间缺一行整根留空，不把下一日开盘、缺行前一日的收盘当作应有价格', () => {
    for (let i = 1; i < june.length - 1; i++) {
      const source = fixture(june.filter((_, n) => n !== i))
      for (const step of ['day', 'week', 'month'] as const) {
        const result = buckets(source, undefined, step)
        const gap = result.bins.find(cell => cell.missing.includes(june[i]!))
        expect(gap?.prices).toBeNull()
        expect(gap?.missing).toEqual([june[i]])
      }
    }
  })
  it('区分首段截断、缺失末段和截止后才出现的记录', () => {
    const src = fixture(june.slice(1, -1))
    const m = buckets(src, undefined, 'month')
    expect(m.bins[0]).toMatchObject({ outside: 1, missing: ['2026-06-30'], pending: 0, prices: null })
    const cut = fixture(june, '2026-06-30', true)
    const earlier = buckets(src, cut, 'month')
    expect(earlier.bins[0]).toMatchObject({ outside: 1, missing: [], pending: 1, prices: null })
    const all = buckets(cut, src, 'day')
    expect(all.days).toBe(20)
    expect(all.ignored).toBe(1)
    expect(all.last).toBe('2026-06-29')
  })
  it('同日两地代码相同，标的独立，不把一侧缺行传播到另一侧', () => {
    const a = fixture(),
      b = fixture(
        june.filter(d => d !== '2026-06-04'),
        '2026-07-02',
        true,
      )
    expect(buckets(a, b, 'month').drawn).toBe(1)
    expect(buckets(b, a, 'month').drawn).toBe(0)
    expect(buckets(b, a, 'day').bins[3]?.missing).toEqual(['2026-06-04'])
    expect(() => buckets(a, { ...a, kind: 'stock', symbol: '600000.SH' }, 'day')).toThrow()
  })
  it('早一日的上海请求过午夜仍以发起日为界，当天和未来不出现', () => {
    const t = Date.parse('2026-06-30T15:59:59.999Z')
    const a = fixture([...june, '2026-07-01', '2026-07-02'], '2026-07-03')
    const b = { ...fixture(june, '2026-07-02', true), requestedAt: t }
    expect(buckets(a, b, 'day')).toMatchObject({ before: '2026-06-30', last: '2026-06-29', ignored: 3 })
    expect(buckets(a, undefined, 'day').last).toBe('2026-07-02')
  })
  it('完整休市周不当作缺行，日历边缘保持未知，日线可以单条显示', () => {
    const f = fixture(sessions('2026-02-09', '2026-02-27'), '2026-03-01')
    expect(buckets(f, undefined, 'week').bins.map(b => [b.start, b.openDays, b.missing])).toEqual([
      ['2026-02-09', 5, []],
      ['2026-02-23', 4, []],
    ])
    const one = fixture(['2024-12-31', '2025-01-02'], '2025-01-03')
    expect(buckets(one, undefined, 'day')).toMatchObject({ outsideCalendar: 1, days: 1, drawn: 1 })
    expect(buckets(one, undefined, 'week').bins[0]).toMatchObject({
      unknown: 2,
      observed: 1,
      pending: 1,
      prices: null,
    })
    expect(buckets(fixture(['2026-06-19', '2026-06-20']), undefined, 'day').bins).toEqual([])
  })
  it('指数保留三位，个股价格限分', () => {
    const index = fixture(['2026-06-01'], '2026-06-02', true)
    index.bars[0]!.last = 12.125
    expect(buckets(index, undefined, 'day').bins[0]?.prices?.last).toBe(12.125)
    expect(() => buckets({ ...fixture(), bars: index.bars }, undefined, 'day')).toThrow()
  })
  it.each([NaN, Infinity, 0, -1, 1e9, 12.1234, 99])('拒绝异常收盘 %s', last => {
    const q = fixture()
    q.bars[0]!.last = last
    expect(() => buckets(q, undefined, 'month')).toThrow()
  })
  it.each(['2026-02-30', '2026-06-29', '2026-06-27', '2026-13-01', '2026-04-019'])(
    '拒绝异常日期或次序 %s',
    date => {
      const q = fixture()
      q.bars[0]!.date = date
      expect(() => buckets(q, undefined, 'week')).toThrow()
    },
  )
  it('缺口跨越整月会保留整月，输入时钟与来源标记先检查', () => {
    const q = fixture(['2026-01-30', '2026-03-02'])
    const feb = buckets(q, undefined, 'month').bins[1]!
    expect(feb.observed).toBe(0)
    expect(feb.missing.length).toBe(14)
    expect(feb.prices).toBeNull()
    expect(() => buckets({ ...q, checkedAt: q.requestedAt }, undefined, 'day')).toThrow()
    expect(() =>
      buckets({ ...q, scope: 'other' } as unknown as DailyHistory, undefined, 'day'),
    ).toThrow()
    expect(() => buckets(q, undefined, 'minute' as Step)).toThrow()
  })
  it('每个周期都能键盘到达，分屏内不跳到别的日期', () => {
    for (const n of [1, 2, 19, 20, 21, 39, 40, 41, 79, 80, 81, 250, 513]) {
      for (const width of [20, 40, 80]) {
        const bins = new Set<number>()
        for (let i = 0; i < n; i++) {
          const { start, end } = pageBounds(n, i, width)
          expect(start <= i && i < end && end <= n && end - start <= width).toBe(true)
          if (i === start)
            for (let j = start; j < end; j++) {
              expect(bins.has(j)).toBe(false)
              bins.add(j)
            }
        }
        expect(bins.size).toBe(n)
      }
    }
    for (const bad of [NaN, -1, 2, 3.4]) expect(() => pageBounds(2, bad, 1)).toThrow()
  })
})
