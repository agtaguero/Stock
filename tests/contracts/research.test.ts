import { describe, expect, it } from 'vitest'
import type { ResearchStatus } from '@stock/contracts'
import { messages } from '../../apps/desktop/main/protocol'
import { acceptState, nextStep, optionsOf } from '../../apps/desktop/renderer/research/model'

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
