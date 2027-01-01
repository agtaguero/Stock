import { it, expect } from 'vitest'
import {
  inspect,
  scenarios,
  total,
  blocked,
  meterOptions,
  labels,
} from '../../apps/desktop/renderer/pilot/httpReports'
import evidence from '../../docs/evidence/p2/cloud-http.json'

it('HTTP 复核只读已核对的固定场景，三个通道共 468 组，另有 12 项无交接', () => {
  expect(total).toBe(468)
  expect(blocked).toBe(12)
  expect(evidence.providers).toEqual(['openai', 'deepseek', 'qwen'])
  expect(evidence.fixtures).toBe(true)
  expect(scenarios).toHaveLength(26)
  expect([...scenarios].sort()).toEqual(evidence.rows.map(x => x.case).sort())
  expect(new Set(scenarios.map(k => labels[k][0])).size).toBe(26)
})
for (const stage of ['tool', 'verdict'] as const)
  it(stage + ' 交接前后的回答与名额逐项可解释', () => {
    const n = stage === 'tool' ? 0 : 1
    let saved = 0,
      adopted = 0
    for (const id of scenarios) {
      for (const [order] of meterOptions) {
        const r = inspect(stage, id, order)!
        const accepted = ['whole', 'pieces', 'bytes'].includes(id)
        const complete = accepted || ['revoked', 'stopped'].includes(id)
        const late = order === 'late'
        expect(r.cases).toBe(18)
        expect(r.applied).toBe(accepted ? 12 : 0)
        expect(r.ready).toBe(complete)
        expect(r.allowed).toBe(accepted && !late)
        expect(r.usable).toBe(accepted && !late && !!n)
        saved += Number(r.allowed)
        adopted += Number(r.usable)
        expect(r.wait).toBe(['limited', 'server'].includes(id) ? 17 : null)
        const first = n + Number(complete)
        const paid = 2 * n + 1
        expect(r.rows.map(row => [row.at, row.end])).toEqual([
          [first + ' 份', first + ' 份'],
          [(late ? n : n + 1) + ' 份', n + 1 + ' 份'],
          [(late ? n : paid) + ' 格', paid + ' 格'],
          [late ? '2 格' : '0 格', '0 格'],
          [late ? '1 席' : '0 席', '0 席'],
        ])
      }
    }
    expect(saved).toBe(6)
    expect(adopted).toBe(n * 6)
  })
it('收完正文也要求正常关闭，停止或缺计量均不恢复旧步骤', () => {
  expect(inspect('verdict', 'lost-end', 'first')?.heading).toBe('未取得合格答卷')
  expect(inspect('verdict', 'whole', 'second')?.heading).toBe('采纳未达标结论')
  for (const k of ['whole', 'stopped', 'revoked'] as const)
    expect(inspect('verdict', k, 'late')?.heading).toBe('只核账，不续做')
})
