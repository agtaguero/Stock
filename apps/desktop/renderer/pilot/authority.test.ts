import { describe as suite, it, expect } from 'vitest'
import { cases, examples, selection, remaining, stages, type Example } from './directorCases'

suite('总监只读复核', () => {
  const keys = Object.keys(cases) as Example[]
  it('20 种情景都有中文核验结果，截止顺序固定', () => {
    expect(keys).toHaveLength(20)
    expect(keys.slice().sort()).toEqual(Object.keys(examples).sort())
    expect(stages).toEqual(['15:20:00', '15:48:00', '15:50:00', '15:50:01'])
    for (const k of keys) {
      const result = selection(k)
      expect(result.detail).toBeTruthy()
      expect(result.lines.map(r => r.name)).toEqual(['A 队', 'B 队', 'C 队', '总监'])
      expect(result.lines.map(r => r.text).join('')).not.toMatch(/待核|undefined|null/)
      expect(!!result.result).toBe(!cases[k].blocked)
    }
  })
  it('冻结不返回目标，合并时每队单独保留预算和完整目标，再按主账户上限裁剪', () => {
    let valid = 0
    for (const k of keys) {
      const { result, verdict } = selection(k)
      if (!result) {
        expect(verdict).toBe('冻结常规再平衡')
        expect(cases[k]).toMatchObject({
          approvedBp: null,
          targetsBp: null,
          beforeBp: null,
          limitedBp: null,
          activeHold: false,
        })
        continue
      }
      valid++
      const { targets, budget, before, after } = result
      const sum = (a: number[]) => a.reduce((x, y) => x + y, 0)
      expect([budget, before, after].map(sum)).toEqual([10000, 10000, 10000])
      for (const [i, x] of targets.entries()) {
        if (!x) expect(budget[i]).toBe(0)
        else expect(sum(x)).toBe(10000)
      }
      const equity = Array.from(
        { length: 4 },
        (_, i) => targets.reduce((w, t, j) => w + (t?.[i] ?? 0) * budget[j]!, 0) / 10000,
      )
      const limited = equity.map(w => Math.min(w, 1000))
      expect(before).toEqual([...equity, 10000 - sum(equity)])
      expect(after).toEqual([...limited, 10000 - sum(limited)])
    }
    expect(valid).toBe(7)
    expect(remaining).toEqual({
      before: 2500,
      net: 2000,
      duplicate: 2000,
      insufficientCash: 1900,
      awaitingCancellation: null,
    })
  })
  it('主动维持、超时沿用、按时空仓和零权重结论不能混同', () => {
    expect(selection('renew').verdict).toBe('总监主动维持配置')
    const carried = selection('both_missed')
    expect(carried.verdict).toBe('沿用原配置')
    expect(carried.lines[1]!.text).toBe('额度不足 · 沿用旧版 v1')
    expect(carried.lines[3]!.text).toBe('断线 · 沿用旧版 v1')
    expect(selection('late_cash').result).toEqual(carried.result)
    const explicit = selection('explicit_cash'),
      zero = selection('zero_weight')
    expect(explicit.result!.budget[1]).toBe(3000)
    expect(zero.result!.budget[1]).toBe(0)
    expect(explicit.lines[1]!.text).toContain('主动全现金')
    expect(zero.lines[1]!.text).toContain('零权重')
    expect(explicit.result!.after).toEqual(zero.result!.after)
    expect(selection('team_missing').result).toBeNull()
  })
})
