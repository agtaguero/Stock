import { describe, it, expect } from 'vitest'
import { byLimit, cases, totals } from '../../../../docs/evidence/p2/team-limits.json'
import { grants, reserveDay } from './teamDay'

describe('团队日次数和三路预留', () => {
  it('按完整的短期与周额度独立逐项核对 2,646 组尝试', () => {
    let checked = 0
    const seen = { admitted: 0, cap: 0, day_limit: 0, day_unassigned: 0 }
    expect(byLimit).toHaveLength(126)
    for (let short = 0; short <= 20; short++)
      for (let week = 0; week <= 20; week++) {
        let controlled: number[] | undefined
        for (const grant of grants) {
          const { extra, standard, record, placed } = reserveDay(grant, short, week)
          const reference = byLimit.find(q => q.grant === grant && q.capacity === Math.min(short, week))
          expect(record).toEqual(reference)
          expect(standard).toHaveLength(6)
          expect(extra).toHaveLength(12)
          expect(extra.filter(r => !r)).toHaveLength(placed)
          const internal = record.available.slice(1, 4)
          controlled ??= internal
          expect(internal).toEqual(controlled)
          seen.admitted += record.winners.length
          for (const key of ['cap', 'day_limit', 'day_unassigned'] as const)
            seen[key] += record.refusals[key] ?? 0
          checked++
        }
      }
    expect(checked).toEqual(cases)
    expect(seen).toEqual(totals)
  })
  it('受限路径不占日次数，没有分配时不占云端额度', () => {
    expect(reserveDay(10, 20, 13).placed).toBe(5)
    expect(reserveDay(10, 19, 20).record.pending).toEqual([18, 2, 1])
    expect(reserveDay(0, 20, 20).record.pending).toEqual([8, 2, 1])
    expect(reserveDay(10, 1, 20).placed).toBe(1)
    expect(reserveDay(10, 2, 20).placed).toBe(0)
    for (const args of [
      [2, 1, 1],
      [1, -1, 0],
      [9, 1.1, 2],
      [10, 20, 21],
      [0, NaN, 20],
    ])
      expect(() => reserveDay(args[0], args[1], args[2])).toThrow()
  })
})
