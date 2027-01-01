import { describe, it, expect } from 'vitest'
import { minuteOffsets } from '../../apps/desktop/renderer/quotes/minuteOffsets'
import { type Point, minuteTime } from '../../apps/desktop/renderer/quotes/minuteReview'
function fixture(): (Point | null)[] {
  return Array.from({ length: 241 }, (_, i) => ({
    bar: {
      slot: i,
      quality: i % 2 ? 'repaired' : 'sampled',
      spread: null,
      closeFen: 10110 - (i % 7),
      shares: 24000000 + 15 * i,
      amountFen: 8400000000000000 + 412 * i,
    },
    reason: null,
    delta: null,
  }))
}
describe('已查分时的固定起点', () => {
  it('按独立的完整钟表检查全天每个标签和四个间距，午间不跳到午后', () => {
    const input = fixture()
    const labels = Array.from({ length: 241 }, (_, i) => minuteTime(i))
    let lunch = 0,
      late = 0,
      both = 0
    for (const i of [0, 1, 34, 38, 120, 151, 239]) input[i] = null
    input[100]!.bar.amountFen -= 500
    input[154]!.bar.shares -= 20
    const initial = structuredClone(input)
    for (const [pos, label] of labels.entries()) {
      const rows = minuteOffsets(input, pos)
      expect(rows.map(x => x.wait)).toEqual([1, 5, 15, 30])
      for (const row of rows) {
        const boundary = new Date('2026-12-30T' + label + ':00Z')
        boundary.setUTCMinutes(boundary.getUTCMinutes() + row.wait)
        const target = boundary.toISOString().slice(11, 16)
        expect(row.label).toBe(target)
        const end = labels.indexOf(target)
        expect(row.slot).toBe(end === -1 ? null : end)
        const a = input[pos]?.bar
        const b = input[end]?.bar
        if (end < 0) {
          expect(row.state).toBe(target > '15:00' ? 'day' : 'lunch')
          if (target > '15:00') late++
          else lunch++
        } else {
          const state = a && b ? 'ready' : a ? 'target' : b ? 'origin' : 'absent'
          if (state === 'ready') both++
          expect(row.state).toBe(state)
        }
        expect(row.end).toEqual(b)
        expect(row.change).toBe(a && b ? b.closeFen - a.closeFen : null)
        if (!a || !b) {
          expect(row.volume).toBeNull()
          continue
        }
        const slice = input.slice(pos, end + 1)
        const missing = slice.filter(x => !x).length
        const drops = slice.slice(1).filter((x, j) => {
          const y = slice[j]
          return x && y && (y.bar.shares > x.bar.shares || y.bar.amountFen > x.bar.amountFen)
        }).length
        expect([row.gaps, row.drops]).toEqual([missing, drops])
        expect(row.volume).toEqual(
          missing || drops
            ? null
            : { shares: b.shares - a.shares, amountFen: b.amountFen - a.amountFen },
        )
      }
    }
    expect([lunch, late]).toEqual([51, 51])
    expect(both).toBeGreaterThan(800)
    expect(input).toEqual(initial)
  })
  it('累计回退后即使终值较大也不算量额。缺行时只保留两端价格和质量', () => {
    const rows = fixture()
    rows[123]!.bar.shares = 0
    const [one, five] = minuteOffsets(rows, 120)
    expect(one).toMatchObject({ label: '13:01', change: -1, volume: { amountFen: 412, shares: 15 } })
    expect(five).toMatchObject({
      label: '13:05',
      state: 'ready',
      change: -5,
      volume: null,
      drops: 1,
      end: { quality: 'repaired' },
    })
    rows[124] = null
    expect(minuteOffsets(rows, 120)[1]).toMatchObject({ change: -5, volume: null, gaps: 1, drops: 1 })
    rows[120] = null
    expect(minuteOffsets(rows, 120)[1]).toMatchObject({ state: 'origin', change: null, volume: null })
    rows[125] = null
    expect(minuteOffsets(rows, 120)[1]).toMatchObject({ state: 'absent' })
  })
  it('零变化和零增量确实可比，收盘钟点计入，之后一律留空', () => {
    const rows = fixture()
    const last = rows[240]!.bar
    Object.assign(last, { ...rows[239]!.bar, slot: 240 })
    expect(minuteOffsets(rows, 239)[0]).toMatchObject({
      label: '15:00',
      change: 0,
      volume: { shares: 0, amountFen: 0 },
    })
    expect(minuteOffsets(rows, 210)[3]!.label).toBe('15:00')
    expect(minuteOffsets(rows, 240).map(r => r.state)).toEqual(Array(4).fill('day'))
    expect(minuteOffsets(rows, 119).map(r => r.state)).toEqual(Array(4).fill('lunch'))
    expect(minuteOffsets(rows, 6)[0]!.change).toBe(6)
  })
  it('无效光标和不完整的时间轴不参与', () => {
    for (const pos of [Infinity, NaN, 5.5, -1, 241])
      expect(() => minuteOffsets(fixture(), pos)).toThrow()
    expect(() => minuteOffsets(fixture().slice(1), 0)).toThrow()
  })
})
