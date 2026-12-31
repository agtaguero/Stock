import { describe, expect, it } from 'vitest'
import type { OnlineQuote } from '@stock/contracts'
import { readQuote } from '../../apps/desktop/main/quotes'
import {
  cacheNote,
  change,
  percent,
  sameDates,
  traces,
} from '../../apps/desktop/renderer/quotes/session'

const early = Date.parse('2026-03-27T23:59:59.998+08:00')
const late = early + 6
function sample(symbol: string, days: number[], at = late): OnlineQuote {
  const result = readQuote(
    {
      ok: true,
      endpoint: 'quote',
      data: days.map(d => ({
        date: '2026-03-' + d,
        open: 10,
        low: 9,
        high: 30,
        last: d,
        volume: d === 26 ? 0 : null,
      })),
    },
    symbol,
    at,
  )
  if (!result.ok) throw Error('invalid quote')
  return result.quote
}
const left = sample('600000.SH', [27, 26, 24, 20, 19, 18, 17, 16], early)
const right = sample('000001.SZ', [27, 26, 25, 24, 20, 19, 18, 17, 16])
describe('同次手动查询的日线只读比较', () => {
  it('采用两次查询中较早的上海请求日，跨午夜接收不放开较早的盘中价', () => {
    const a = sameDates(left, right, 'all')
    expect(a).toMatchObject({
      before: '2026-03-27',
      excluded: 2,
      matched: 7,
      available: 7,
      leftOnly: 0,
      rightOnly: 1,
    })
    expect(a.days.at(-1)).toMatchObject({
      date: '2026-03-26',
      left: { bp: 6250n, lots: 0 },
      right: { bp: 6250n },
    })
    expect(a.days[0].left).toEqual({ close: 16, lots: null, bp: 0n })
    const crossed = { ...left, receivedAt: late, evidence: { ...left.evidence, checkedAt: late } }
    expect(sameDates(crossed, right, 'all')).toEqual(a)
    expect(sameDates(right, left, 'all')).toMatchObject({ matched: 7, leftOnly: 1, rightOnly: 0 })
  })
  it('选最近五个共同日，保留区间内单边、双边缺行，不跨过缺口连线', () => {
    const a = sameDates(left, right, '5')
    expect(a.matched).toBe(5)
    expect(a.days.map(v => v.date.slice(-2))).toEqual(['18', '19', '20', '23', '24', '25', '26'])
    expect(a.days[3]).toEqual({ date: '2026-03-23', left: null, right: null })
    expect(a.days[5].left).toBeNull()
    expect(a.days[5].right?.close).toBe(25)
    expect(traces(a.days, 'left').map(g => g.length)).toEqual([3, 1, 1])
    expect(traces(a.days, 'right').map(g => g.length)).toEqual([3, 3])
    expect(a.days[0].left?.bp).toBe(0n)
    expect(sameDates(left, right, '10').days).toEqual(sameDates(left, right, 'all').days)
  })
  it('同一天不等于同一时刻，未确认日历和不满两日均不成图', () => {
    const other = sample('300001.SZ', [27, 26])
    expect(sameDates(left, other, '5')).toMatchObject({ available: 1, days: [] })
    const out = { ...right, bars: right.bars.map(r => ({ ...r, date: r.date.replace('2026', '2024') })) }
    expect(sameDates(left, out, 'all')).toMatchObject({ calendarUnknown: 9, available: 0, days: [] })
    expect(() => sameDates(left, left, 'all')).toThrow()
    expect(() =>
      sameDates(left, { ...right, evidence: { ...right.evidence, requestedAt: late + 1 } }, 'all'),
    ).toThrow()
  })
  it('以整数分保留精度，正负半个基点对称舍入', () => {
    expect(percent(change(200.01, 200))).toBe('+0.01%')
    expect(percent(change(199.99, 200))).toBe('−0.01%')
    expect(percent(change(12, 12))).toBe('0.00%')
    expect(percent(change(12, 10))).toBe('+20.00%')
    expect(percent(change(8.11, 16.22))).toBe('−50.00%')
    expect(change(9_000_000_000_000, 0.01)).toBe(8_999_999_999_999_990_000n)
    for (const n of [0, 0.001, NaN, Infinity, -1]) expect(() => change(10, n)).toThrow()
  })
  it('每份报价独立提示缓存、降级、接收时长和标的核验限制', () => {
    expect(cacheNote(left, early - 1)).toContain('本机时钟倒退')
    const lateNote = cacheNote({ ...left, stale: true, degraded: true }, early + 300000)
    for (const text of ['旧缓存', '服务降级', '超过 5 分钟', '按请求代码关联'])
      expect(lateNote).toContain(text)
    expect(cacheNote(right, late + 299999)).not.toContain('超过')
  })
})
