import { describe, expect, it } from 'vitest'
import type { ArchivedMinute, MinuteArchive } from '@stock/contracts'
import { readQuote } from '../../apps/desktop/main/quotes'
import { minuteOffsets } from '../../apps/desktop/renderer/quotes/minuteOffsets'
import { minuteRange } from '../../apps/desktop/renderer/quotes/minuteRange'
import { minuteTime, reviewMinutes } from '../../apps/desktop/renderer/quotes/minuteReview'
import { signed, spanUnits } from '../../apps/desktop/renderer/quotes/minuteFormat'

const bars = (): ArchivedMinute[] =>
  Array.from({ length: 241 }, (_, slot) => ({
    slot,
    closeFen: 995 + (slot % 11),
    spread: { openFen: 1000, lowFen: 500, highFen: 2000 },
    shares: 100 * (slot + 1),
    amountFen: 10000 + 2001 * slot,
    quality: slot === 119 ? 'sealed' : slot === 120 ? 'repaired' : 'sampled',
  }))

function view(input = bars()) {
  const date = '2026-12-30'
  const symbol = '600000.SH'
  const at = Date.parse('2026-12-30T16:00:00Z')
  const reply = readQuote(
    {
      ok: true,
      endpoint: 'quote',
      data: [{ date, open: 10, high: 20, low: 5, last: 10.04, volume: 241, amount: 4902.4 }],
    },
    symbol,
    at,
  )
  if (!reply.ok) throw Error('虚构日线无效')
  const archive: MinuteArchive = {
    symbol,
    date,
    source: 'wmshare/min_bars',
    identity: 'request-only',
    updatedLabel: date + ' 16:00:00',
    requestedAt: at,
    receivedAt: at,
    checkedAt: at,
    bars: input,
  }
  const result = reviewMinutes(reply.quote, archive)
  if (!result || result.reasons.length) throw Error('虚构分时与日线无法对照')
  return result.points
}

describe('盘后分时的两点区间', () => {
  it('独立钟表复算全天 58,081 种有序选择，含同格、倒选及跨午休', () => {
    const points = view()
    const copy = structuredClone(points)
    const clock = points.map((_, i) => Date.parse('2026-12-30T' + minuteTime(i) + ':00Z') / 60000)
    let lunch = 0,
      same = 0,
      continuous = 0,
      reversed = 0
    for (let from = 0; from < points.length; from++) {
      for (let to = 0; to < points.length; to++) {
        const actual = minuteRange(points, from, to)
        const a = Math.min(from, to),
          b = Math.max(from, to)
        const prices = copy.slice(a, b + 1).map(p => p!.bar.closeFen)
        const elapsed = clock[b] - clock[a]
        const interrupted = elapsed !== b - a
        const high = Math.max(...prices),
          low = Math.min(...prices)
        const steps = b - a - Number(interrupted)
        if (
          actual.first !== a ||
          actual.last !== b ||
          actual.reversed !== from > to ||
          actual.elapsed !== elapsed ||
          actual.lunch !== interrupted ||
          actual.valid !== steps ||
          actual.expected !== steps ||
          actual.visible !== prices.length ||
          actual.change !== prices.at(-1)! - prices[0] ||
          actual.high?.bar.slot !== a + prices.indexOf(high) ||
          actual.low?.bar.slot !== a + prices.indexOf(low) ||
          actual.high.ties !== prices.filter(n => n === high).length ||
          actual.low.ties !== prices.filter(n => n === low).length ||
          (interrupted || !steps
            ? actual.volume !== null
            : actual.volume?.amountFen !== steps * 2001 || actual.volume.shares !== steps * 100)
        )
          throw Error('区间与独立复算不符 ' + from + ' 至 ' + to)
        if (from > to) reversed++
        if (interrupted) lunch++
        else if (a === b) same++
        else continuous++
      }
    }
    expect({ lunch, same, continuous, reversed }).toEqual({
      lunch: 29040,
      same: 241,
      continuous: 28800,
      reversed: 28920,
    })
    expect(points).toEqual(copy)
  })
  it('午间隔 91 分钟，不把午休当缺格或正常增量，保留原标记', () => {
    const points = view()
    expect(minuteRange(points, 120, 119)).toMatchObject({
      reversed: true,
      elapsed: 91,
      lunch: true,
      valid: 0,
      expected: 0,
      missing: 0,
      volume: null,
      change: 1,
      start: { quality: 'sealed' },
      end: { quality: 'repaired' },
    })
    expect(minuteRange(points, 118, 121)).toMatchObject({
      valid: 2,
      expected: 2,
      lunch: true,
      volume: null,
    })
    expect(minuteRange(points, 120, 121).volume).toEqual({ shares: 100, amountFen: 2001 })
  })
  it('计入两端收盘，忽略格内高低。并列只取时钟最早一格', () => {
    const input = bars()
    input[10].quality = 'unknown'
    input[10].spread = null
    expect(minuteRange(view(input), 21, 0)).toMatchObject({
      high: { ties: 2, bar: { closeFen: 1005, slot: 10, quality: 'unknown' } },
      low: { ties: 2, bar: { closeFen: 995, slot: 0 } },
      change: 10,
    })
  })
  it('缺行不补价，区分中途缺格、缺一个或两个端点、全部缺行', () => {
    const points = view(bars().filter(b => ![35, 36, 38].includes(b.slot)))
    expect(minuteRange(points, 34, 37)).toMatchObject({
      visible: 2,
      missing: 2,
      valid: 0,
      expected: 3,
      change: 3,
      volume: null,
    })
    expect(minuteRange(points, 35, 39)).toMatchObject({ change: null, missing: 3, volume: null })
    expect(minuteRange(points, 38, 36)).toMatchObject({
      start: undefined,
      end: undefined,
      change: null,
      visible: 1,
      missing: 2,
      high: { ties: 1, bar: { slot: 37 } },
    })
    expect(minuteRange(points, 36, 35)).toMatchObject({
      change: null,
      visible: 0,
      high: null,
      low: null,
      volume: null,
    })
    expect(minuteRange(points, 35, 35).missing).toBe(1)
  })
  it('量或额任一累计回退即拒绝整段量额，起点之前的回退不影响后续', () => {
    const input = bars()
    input[41].shares = 0
    input[43].amountFen = 0
    const points = view(input)
    expect(minuteRange(points, 45, 40)).toMatchObject({
      drops: 2,
      valid: 3,
      expected: 5,
      missing: 0,
      volume: null,
      change: -6,
    })
    expect(minuteRange(points, 43, 45)).toMatchObject({ drops: 0, valid: 2, volume: { shares: 200 } })
    points[45]!.delta!.amountFen++
    expect(minuteRange(points, 43, 45).volume).toBeNull()
  })
  it('同格无相邻增量，跨格实际零增量按零显示，分值不丢精度', () => {
    const input = bars()
    input[90] = { ...input[89], slot: 90 }
    const points = view(input)
    expect(minuteRange(points, 90, 90)).toMatchObject({
      elapsed: 0,
      visible: 1,
      valid: 0,
      change: 0,
      volume: null,
    })
    expect(minuteRange(points, 89, 90)).toMatchObject({
      valid: 1,
      change: 0,
      volume: { shares: 0, amountFen: 0 },
    })
    expect(spanUnits(8400000000000003)).toBe('84,000,000,000,000.03')
    expect([signed(-1), signed(0), signed(1), signed(null)]).toEqual(['−0.01', '0.00', '+0.01', '—'])
  })
  it('缺格、回退和正常记录混合时，原四档可选的 862 个终点与区间读数一致', () => {
    const input = bars()
    input[61].amountFen = 0
    input[180].shares = 0
    const points = view(input.filter(bar => ![35, 36, 122].includes(bar.slot)))
    let checked = 0
    for (let i = 0; i < points.length; i++) {
      for (const offset of minuteOffsets(points, i)) {
        if (offset.slot === null) continue
        const range = minuteRange(points, i, offset.slot)
        expect(range.elapsed).toBe(offset.wait)
        expect(range.change).toBe(offset.change)
        expect(range.volume).toEqual(offset.volume)
        checked++
      }
    }
    expect(checked).toBe(862)
  })
  it('拒绝无效序号与不完整的时间轴', () => {
    const points = view()
    for (const i of [-1, 241, 0.5, NaN, Infinity]) {
      expect(() => minuteRange(points, i, 1)).toThrow(RangeError)
      expect(() => minuteRange(points, 1, i)).toThrow(RangeError)
    }
    expect(() => minuteRange(points.slice(1), 0, 1)).toThrow(RangeError)
  })
})
