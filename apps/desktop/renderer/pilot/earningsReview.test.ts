import { describe, it, expect } from 'vitest'
import {
  editions,
  totals,
  rows,
  signatures,
  times,
} from '../../../../docs/evidence/p2/earnings-review.json'
import { earnings, arrivals, type Arrival } from './earningsReview'

const quick = [140, 140, 140, 140] as const
describe('A 组报告更正', () => {
  it('两个累计口径相减，不能在中间八秒合成一版，也不能用早一版签署代签', () => {
    for (let i = 99; i <= 180; i++) {
      const e = earnings(quick, i, 'sign')
      const original = i >= 100 && i < 120
      const corrected = i >= 128 && i < 180
      const item = original ? editions[0] : corrected ? editions[1] : null
      expect(e.quarter).toEqual(item?.quarter ?? null)
      expect(e.refs).toEqual(item?.refs ?? null)
      expect(e.originalSigned).toBe(i >= 105)
      expect(e.experiments).toBe(i < 100 ? 0 : i < 128 ? 1 : 2)
      expect(e.signed).toBe(i >= 141 ? 141 : null)
      expect(e.check !== null).toBe(i >= 160 && i < 180)
      if (e.check)
        expect(e.check).toEqual({ cash: 70000000, difference: 9000000, regular: -19000000, keep: false })
    }
    for (const i of [112, 115, 119]) expect(earnings(quick, i, 'sign').available).toBe(1)
    expect(earnings(quick, 120, 'sign').issue).toBe('partial')
    expect(earnings(quick, 180, 'sign').issue).toBe('withdrawn')
  })
  it('逐一对照 256 次实际协议和计量组合，未到证据不可预知，缺席、撤权、撤回时不能采用', () => {
    expect(arrivals).toEqual(times)
    const clocks: Record<string, number> = {}
    const counts = { signed: 0, late: 0, missing: 0 }
    let index = 0
    for (const a of arrivals)
      for (const b of arrivals)
        for (const c of arrivals)
          for (const d of arrivals) {
            const t = [a, b, c, d]
            const r = earnings(t, 160, 'sign')
            const code = rows[Math.floor(index / 16)][index % 16]
            if (r.signed !== null) {
              counts.signed++
              clocks[r.signed] = (clocks[r.signed] ?? 0) + 1
              expect(code).toBe('S')
            } else if (r.issue === 'late') {
              counts.late++
              expect(code).toBe('L')
            } else {
              counts.missing++
              expect(code).toBe('M')
            }
            for (const i of [
              103, 118, 120, 127, 128, 130, 131, 139, 140, 157, 158, 159, 160, 179, 180,
            ]) {
              const v = earnings(t, i, 'sign')
              const restricted = t.map(s => (s !== null && s <= i ? s : null))
              expect(earnings(restricted, i, 'sign')).toEqual(v)
              expect(earnings(t, i, 'stop').check).toBeNull()
              expect(earnings(t, i, 'skip').signed).toBeNull()
              expect(v.teamCalls).toBeGreaterThanOrEqual(v.teamBilled)
              expect(v.labCalls).toBeGreaterThanOrEqual(v.labBilled)
              expect(!!v.check).toBe(code === 'S' && i >= 160 && i < 180)
            }
            index++
          }
    expect(index).toBe(256)
    expect(counts).toEqual(totals)
    expect(clocks).toEqual(signatures)
  })
  it('拒绝自造凭证与时刻', () => {
    for (const time of [0, 98, 181, NaN, 120.5]) expect(() => earnings(quick, time, 'sign')).toThrow()
    for (const v of [[], [...quick, 140], Array(4), [1, 2, 3, 4]])
      expect(() => earnings(v as Arrival[], 160, 'sign')).toThrow()
  })
})
