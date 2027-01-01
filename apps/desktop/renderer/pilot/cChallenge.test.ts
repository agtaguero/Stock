import { describe, it, expect } from 'vitest'
import { examples, totals, samples } from '../../../../docs/evidence/p2/c-challenge.json'
import { arrivalSeconds, challenge, type Stamp } from './cChallenge'

describe('C 队独立反证', () => {
  it('按 256 组登记时刻复核四份初稿凭证和公开结果', () => {
    const counts = { all: 0, signed: 0, late: 0, missing: 0 }
    for (const a of arrivalSeconds)
      for (const b of arrivalSeconds)
        for (const c of arrivalSeconds)
          for (const d of arrivalSeconds) {
            const stamps = [a, b, c, d]
            const done = challenge(stamps, 160, 'sign')
            counts.all++
            if (done.usable) counts.signed++
            else if (done.issued) counts.late++
            else counts.missing++
            for (let n = 153; n <= 160; n++) {
              const step = challenge(stamps, n, 'sign')
              const seen = stamps.map(s => (s !== null && s > n ? null : s))
              expect(challenge(seen, n, 'sign')).toEqual(step)
              expect(step.usable).toBe(n === 160 && done.usable)
              expect(step.record.pending + step.record.settled).toBe(step.calls)
              expect(challenge(stamps, n, 'skip').record.signed).toBeNull()
              expect(challenge(stamps, n, 'stop').usable).toBeFalsy()
            }
          }
    expect(counts).toEqual(totals)
    for (const { clocks, ...result } of examples)
      expect(challenge(clocks as Stamp[], 160, 'sign').record).toEqual(result)
  })
  it('公开后用六组原量独立核对门槛和缺口', () => {
    expect(samples).toHaveLength(6)
    for (const s of samples) {
      const avg = s.before.reduce((a, b) => a + b, 0) / 5
      expect(s.double).toBe(Math.ceil(avg * 2))
      expect(s.triple).toBe(Math.ceil(avg * 3))
      expect(s.volume).toBeGreaterThanOrEqual(s.double)
      expect(s.gap).toBe(s.triple - s.volume)
    }
    for (const list of [[], [null, null, null], [154, 154, 154, 155], [156, 154, 154, 157, 156]])
      expect(() => challenge(list as Stamp[], 160, 'sign')).toThrow()
    for (const n of [153.5, 152, 161, NaN])
      expect(() => challenge([156, 156, 156, 156], n, 'sign')).toThrow()
  })
})
