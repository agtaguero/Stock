import { describe, expect, it } from 'vitest'
import { advance, checkedEstimate, type Intent, type ImpactTrial } from './impact'
import report from '../../../../docs/evidence/p2/impact.json'
const start: ImpactTrial = { count: 0, stopped: false }
const trial: Intent = { kind: 'queue', index: 4, purpose: 'trial' }
const run: Intent = { kind: 'run', sequence: 1 }

describe('自研工具', () => {
  it('recomputes every pre-fill estimate, preserving independent results', () => {
    expect(report.rows.map((_, i) => checkedEstimate(i))).toEqual([40, 60, 80, 74, 94, 114])
    expect(report.rows.every((r, i) => r.fixed === checkedEstimate(i) && r.replay === r.fixed)).toBe(
      true,
    )
    expect(report.cases.filter(t => !t['1.0'].passed)).toHaveLength(2)
    expect(report.cases.every(t => t['1.1'].passed)).toBe(true)
    expect(report.rows.reduce((n, r) => n + r.independent - r.fixed, 0)).toBe(2 * 6)
  })
  it('rejects unsupported inputs, unissued calls and writes', () => {
    for (const index of [-1, 0.2, 6, NaN, Infinity])
      expect(advance(start, { ...trial, index })).toBe(start)
    for (const purpose of ['account', 'export', 'execute', 'network', 'code'])
      expect(advance(start, { ...trial, purpose } as Intent)).toBe(start)
    expect(advance(start, run)).toBe(start)
    expect(advance({ ...start, count: 64 }, trial).pending).toBeUndefined()
  })
  it('rechecks permission after queuing, does not resume or replay', () => {
    const queued = advance(start, trial)
    expect(advance(queued, trial)).toBe(queued)
    const done = advance(queued, run)
    expect(done.completed).toMatchObject({ index: 4, estimate: 94 })
    expect(advance(done, run)).toBe(done)
    const second = advance(done, { ...trial, purpose: 'research', index: 2 })
    expect(advance(second, run)).toBe(second)
    const stopped = advance(second, { kind: 'stop' })
    expect(stopped).toEqual({ count: 2, stopped: true, cancelled: 2 })
    expect(advance(stopped, { kind: 'run', sequence: 2 })).toBe(stopped)
    expect(advance(stopped, trial)).toBe(stopped)
    expect(advance(done, { kind: 'stop' }).completed).toBeUndefined()
  })
})
