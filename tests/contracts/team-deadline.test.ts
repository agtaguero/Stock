import { expect, it } from 'vitest'
import {
  initial,
  timing,
  controls,
  signature,
  read,
  scenarios,
  chief,
  decision,
  clock,
  cause,
  type Scenario,
} from '../../apps/desktop/renderer/pilot/deadlineCases'
import archive from '../../docs/evidence/p2/team-deadline.json'

it('uses Shanghai clocks and fixed test assignments', () => {
  expect(archive.jobs).toEqual([
    ['openai', 'B'],
    ['deepseek', 'B-counter'],
    ['qwen', 'comparison'],
  ])
  expect(archive.matrix.length).toBe(256)
  expect(new Set(archive.matrix.map(row => row.times.join(','))).size).toBe(256)
  expect(timing).toEqual({ team: 160, director: 280, use: 281, wait: 1 })
  expect([158, 159, 160, 280, 281, null].map(clock)).toEqual([
    '15:47:58',
    '15:47:59',
    '15:48:00',
    '15:50:00',
    '15:50:01',
    '未收到',
  ])
})
it('checks every visible time against the original four clocks, including incomplete pairs', () => {
  const seen = [0, 0, 0, 0]
  for (const a of controls)
    for (const b of controls)
      for (const c of controls)
        for (const d of controls) {
          const stamps = [a, b, c, d] as const
          const last = stamps.every(Boolean) ? Math.max(...stamps) : 0
          seen[last ? last - 158 : 3]++
          for (const slot of [0, 1, 2] as const) {
            const s = read('grid', stamps, slot)
            const at = [159, 160, 281][slot]
            expect(s.at).toBe(at)
            expect(s.result.signature).toBe(last ? last + 1 : null)
            expect(s.result.cashBp).toBe(last === 158 ? 7780 : 7270)
            expect(s.result.manager?.version).toBe(last === 158 ? 2 : 1)
            for (const [i, lane] of s.ledger.entries()) {
              const stream = [a, c, 120][i]
              const meter = [b, d, 121][i]
              const charged = !!meter && meter <= at
              const answered = !!stream && stream <= at
              expect([lane.stream, lane.meter]).toEqual([stream || null, meter || null])
              expect(lane.ready).toBe(stream && meter ? Math.max(stream, meter) : null)
              expect(lane.state.usable).toBe(charged && answered)
              expect(lane.state.held).toBe(charged ? 0 : 2)
              expect(lane.state.weekly).toBe(charged ? 3 : 1)
              expect(lane.state.tokens).toBe(answered ? 470 : 200)
            }
          }
        }
  expect(seen).toEqual([1, 15, 65, 175])
})
it('keeps a failed handoff, a carried version and a signed hold distinct', () => {
  const view = (key: Scenario) => read(key, initial, 2)
  expect(signature(view('grid'))).toBe('最早 15:48:00')
  expect(signature(view('lateMeter'))).toBe('最早 15:48:21')
  expect(signature(view('foreign'))).toBe('拒绝代签')
  expect(signature(view('renew'))).toContain('签署维持')
  expect(signature(view('none'))).toBe('未签署')
  expect(decision(view('none'))[1]).toBe(decision(view('renew'))[1])
  expect(decision(view('none'))[0]).not.toBe(decision(view('renew'))[0])
  expect(chief(view('director'))).toContain('15:50:00 沿用')
  expect(chief(view('dual'))).toContain('未收到')
  expect(view('restart').ledger[1].state.usable).toBe(false)
  expect(view('lateMeter').ledger[1].state.usable).toBe(true)
  expect(view('emptyComparison').result).toEqual(view('base').result)
  expect(view('comparison').result).toEqual(view('base').result)
  const blocked = []
  for (const name of Object.keys(scenarios) as Scenario[]) {
    const s = view(name)
    if (s.result.blocked) {
      blocked.push(name)
      expect(decision(s)).toEqual(['冻结常规再平衡', '不生成目标'])
    }
    expect([cause(s), ...decision(s), signature(s), chief(s)].join(' ')).not.toMatch(
      /undefined|null|NaN/,
    )
  }
  expect(blocked).toEqual([
    'missing',
    'expired',
    'revoked',
    'restart',
    'remove',
    'withdraw',
    'expiry',
    'stop',
    'budget',
  ])
})
