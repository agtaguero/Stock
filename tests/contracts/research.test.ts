import { describe, expect, it } from 'vitest'
import type { ResearchStatus } from '@stock/contracts'
import { messages } from '../../apps/desktop/main/protocol'
import { acceptState, nextStep, optionsOf, planPage } from '../../apps/desktop/renderer/research/model'

const identity = {
  database: 'c'.repeat(32),
  location: 'server',
  revision: 7,
  operation: 'bcc58d34-8495-4fa6-b8f1-a853110d9449',
}
const grants = {
  research: true,
  background: false,
  pay: false,
  send: false,
  search: false,
  trade: false,
  writeTools: false,
}
const start = {
  ...identity,
  action: 'start',
  options: {
    permissions: grants,
    minutes: 30,
    budgetFen: 0,
    recipient: 'fixture',
    scenario: 'normal',
  },
}

describe('offline research IPC', () => {
  it('permits only narrow settings and an idempotent intent', () => {
    const parse = (changes: object) =>
      messages.researchCommand.safeParse({ ...start, ...changes }).success
    expect(parse({})).toBe(true)
    expect(parse({ action: 'save' })).toBe(true)
    expect(parse({ action: 'revoke', permission: 'background', options: undefined })).toBe(true)
    for (const change of [
      { action: 'stop' },
      { action: 'trade' },
      { permission: 'pay' },
      { revision: 1.2 },
      { location: 'remote' },
      { options: undefined },
      { database: '...' },
      { operation: 'reused' },
      { actualFen: 3 },
      { path: '/tmp/test' },
      { model: 'unapproved' },
    ])
      expect(parse(change)).toBe(false)
    for (const change of [
      { budgetFen: 1 },
      { budgetFen: 15001, permissions: { ...grants, pay: true } },
      { minutes: 0 },
      { minutes: 1441 },
      { recipient: 'redirect' },
      { token: 'no' },
      { permissions: { ...grants, send: 'yes' } },
      { permissions: { ...grants, runTool: true } },
    ])
      expect(parse({ options: { ...start.options, ...change } })).toBe(false)
    expect(messages.research.parse({ operation: start.operation, plan: 3 }).plan).toBe(3)
    for (const bad of [{ plan: -1 }, { plan: 0 }, { plan: 1.1 }, { token: 'no' }, { operation: 'url' }])
      expect(messages.research.safeParse(bad).success).toBe(false)
  })
  it('cannot overwrite the current plan with an old snapshot or another database', () => {
    const sample = (serial: number, confirmed: string, location = 'local', database = 'db') =>
      ({ plan: { serial }, confirmed, location, database }) as ResearchStatus
    const current = sample(10, '10:00')
    expect(acceptState(null, current)).toBe(true)
    expect(acceptState(current, sample(9, '10:01'))).toBe(false)
    expect(acceptState(current, sample(10, '09:59'))).toBe(false)
    expect(acceptState(current, sample(12, '10:02', 'server'))).toBe(false)
    expect(acceptState(current, sample(12, '10:02', 'local', 'other'))).toBe(false)
    expect(acceptState(current, sample(10, '10:01'))).toBe(true)
    expect(acceptState(current, sample(11, '09:59'))).toBe(true)
  })
  it('fills missing optional grants with off, never derives a send from research', () => {
    const sample = {
      options: { permissions: { research: true } },
      phase: 'running',
      jobs: [{ stage: 'unknown' }],
    } as ResearchStatus['plan']
    expect(optionsOf(sample)).toEqual(start.options)
    expect(nextStep(sample)).toContain('不会重发')
    expect(nextStep({ ...sample, phase: 'paused' })).toContain('授权')
  })
})

describe('历史计划分页', () => {
  it('首轮无历史，满 20 轮才出现下一页', () => {
    expect(planPage(1, null)).toEqual({ ids: [], earlier: null, later: null })
    expect(planPage(21, 1).ids.at(-1)).toBe(1)
    expect(planPage(21, 1).earlier).toBeNull()
    expect(planPage(22, null).earlier).toBe(1)
    expect(planPage(22, 1)).toEqual({ ids: [1], earlier: null, later: 21 })
  })
  it('所有历史编号各出现一次，翻回时选中较新页首项', () => {
    for (const current of [2, 19, 20, 21, 22, 40, 41, 42, 178, 3030]) {
      const seen: number[] = []
      let page = planPage(current, null)
      while (true) {
        expect(page.ids.length).toBeLessThanOrEqual(20)
        seen.push(...page.ids)
        if (page.earlier === null) break
        const next = planPage(current, page.earlier)
        expect(next.later).toBe(page.ids[0])
        expect(next.ids[0]).toBe(page.earlier)
        page = next
      }
      expect(seen).toEqual(Array.from({ length: current - 1 }, (_, i) => current - 1 - i))
    }
  })
})
