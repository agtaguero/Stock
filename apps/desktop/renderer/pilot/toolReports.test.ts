import { describe, expect, it } from 'vitest'
import { toolReports, toolRules } from './toolReports'

describe('工具和续问的合成分段回执', () => {
  for (const provider of ['openai', 'deepseek', 'qwen'] as const) {
    it(provider + ' 分别保留无用量、部分核账、拒绝和采纳', () => {
      const report = toolReports(provider)
      expect(new Set(report.map(r => r.key)).size).toBe(12)
      expect(new Set(report.map(r => r.label)).size).toBe(12)
      expect(toolRules[provider]).toBeTruthy()
      for (const row of report) {
        expect(row.externalRequests).toBe(0)
        expect(row.spentFen).toBe(0)
        expect(row.localFallback).toBe(false)
        expect(row.verified).toBe(['duplicate', 'complete'].includes(row.key))
        expect(row.first).toBe(row.usageTokens ? '200 tokens' : '待核')
        expect(row.toolCalls).toBe(Number(row.requests === 2 || row.key === 'quota'))
        if (row.pending) expect(row.total).toContain('待核')
        else expect(row.total).toBe(row.usageTokens + ' tokens')
        if (row.requests === 1) expect(row.answer).toBe('未发出')
        else expect(row.answer).toBe(row.pending ? '待核' : '270 tokens')
        if (row.key === 'duplicate') expect(row.duplicateReceipts).toBe(2)
        if (row.key === 'answerLost') expect(row.total).toBe('200 tokens，另有待核')
        if (row.key === 'noUsage') expect(row.total).toBe('待核')
        if (row.key === 'late') expect(row).toMatchObject({ usageTokens: 200, pending: 0, toolCalls: 0 })
      }
    })
  }
})
