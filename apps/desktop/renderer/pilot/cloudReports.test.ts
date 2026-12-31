import { describe, it, expect } from 'vitest'
import {
  costCases,
  costDetails,
  scenariosFor,
  monthly,
  restarts,
  resets,
  wireRules,
} from './cloudReports'

describe('纯云端的离线回执演练', () => {
  it('覆盖套餐与两条聊天流中所有情景，分开无请求、缺用量和已核回执', () => {
    let total = 0
    for (const key of ['openai', 'deepseek', 'qwen'] as const) {
      const rows = scenariosFor(key)
      total += rows.length
      expect(new Set(rows.map(r => r.label)).size).toBe(key === 'openai' ? 11 : 12)
      expect(wireRules[key]).toBeTruthy()
      for (const item of rows) {
        expect(item.state).toBeTruthy()
        if (item.verified) {
          expect(item.tokens).toBe(key === 'openai' ? 270 : 470)
          expect(item.pending).toBe(0)
        }
        if (item.pending) expect(item.verified).toBe(false)
        if (item.requests === 0) expect(item.tools).toBe(0)
      }
      if (key === 'openai') {
        expect(rows.find(r => r.key === 'lostTerminal')).toMatchObject({ pending: 1, tokens: null })
        expect(rows.find(r => r.key === 'default')).toMatchObject({
          pending: 0,
          tokens: null,
          requests: 0,
        })
      } else {
        expect(rows.find(r => r.key === 'duplicate')).toMatchObject({
          duplicates: 1,
          tokens: 470,
          verified: true,
        })
        expect(rows.find(r => r.key === 'missing_usage')).toMatchObject({ pending: 1, tokens: 200 })
      }
    }
    expect(total).toBe(35)
  })
  it('跨月占用不能转为新月份费用，重发全部被拒', () => {
    expect(Object.keys(resets).sort()).toEqual(Object.keys(restarts).sort())
    for (const result of Object.values(resets)) {
      expect(result.januarySettled).toBe(0)
      expect(result.januaryHeld + result.januaryAvailable).toBe(15000)
      expect(result.resendRejected).toBe(3)
    }
    expect(resets.sent.pending).toBe(3)
    expect(resets.partial.decemberSettled).toBe(240)
    expect(resets.partial.pending).toBe(0)
  })
  it('估算表的十个岗位和独立月报都保持闭合，缺单价不填零', () => {
    for (const c of costCases) {
      const view = costDetails(c.id)
      expect(view.roles.reduce((n, row) => n + row.count, 0)).toBe(2460)
      expect(view.roles.filter(r => r.selected).reduce((n, r) => n + r.count, 0)).toBe(view.selected)
    }
    expect(costDetails('1').remaining).toBe(-346)
    expect(costDetails('half')).toMatchObject({ factor: 0.5, estimatedFen: 18687 })
    expect(costDetails('metered')).toMatchObject({ factor: 0, estimatedFen: 90470 })
    expect(costDetails('unquoted')).toMatchObject({ estimatedFen: null, remaining: null })
    expect(() => costDetails('invalid')).toThrow()
    for (const report of [monthly.before, monthly.after]) {
      expect(report.settledFen + report.heldFen + report.remainingFen).toBe(monthly.capFen)
      expect(report.rows.reduce((n, row) => n + (row.avoidedFen ?? 0), 0)).toBe(180)
      expect(report.rows.filter(row => row.stage !== 'not_sent')).toHaveLength(7)
      expect(Object.values(report.counts).reduce((n, r) => n + r, 0)).toBe(12)
    }
    expect(monthly.before.finalFen).toBeNull()
    expect(monthly.after.finalFen).toBe(310)
  })
})
