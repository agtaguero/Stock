import { describe, expect, it } from 'vitest'
import { amount, calculate, empty, expenseFields, illustration, type State } from './projectLedger'

const entry: State = {
  amounts: {
    ...empty,
    capital: '200000',
    team: '8000',
    delay: '6000',
    benchmark: '5000',
    data: '1000',
    model: '300',
    notice: '20',
    infra: '180',
    existing: '700',
  },
  sameBasis: true,
  noFlow: true,
}
const run = (amounts: Partial<State['amounts']>) =>
  calculate({ ...entry, amounts: { ...entry.amounts, ...amounts } })

describe('个人跟随与项目开销分账', () => {
  it('保留延期后的负结果，不拿任何模拟账户代替本人', () => {
    const { report } = calculate(entry)
    expect(report).toEqual({ ...illustration, existing: 70000 })
    expect(report.team.increment).toBe(150000)
    expect(report.delay).toEqual({ net: 600000, gap: 100000, increment: -50000 })
    expect(report.personal).toEqual({ net: null, gap: null, increment: null })
  })
  it('已扣费的损益不再扣交易费，固定订阅单列，不混入新增支出', () => {
    const result = run({ personal: '6500', existing: '12345.67' }).report
    expect(result.personal.increment).toBe(0)
    expect(result.existing).toBe(1234567)
    expect(run({ personal: '-0.01' }).report.personal.increment).toBe(-650001)
    expect(run({ team: '', delay: '', personal: '0' }).report.personal.increment).toBe(-650000)
    expect(run({ personal: '0', existing: '' }).report.personal.increment).toBe(-650000)
  })
  it('无资金流与同口径均须确认，缺少本金或基准保留空值', () => {
    for (const f of ['sameBasis', 'noFlow'] as const) {
      const { report, comparable } = calculate({ ...entry, [f]: false })
      expect(comparable).toBe(false)
      expect(report.delay.gap).toBeNull()
      expect(report.team.increment).toBeNull()
    }
    for (const part of [
      { capital: '0' },
      { capital: '' },
      { benchmark: '' },
      { benchmark: '-200000.01' },
    ])
      expect(run(part).report.team.increment).toBeNull()
    expect(run({ team: '-200001' }).invalid).toContain('team')
    expect(run({ personal: '-200000' }).report.personal.net).toBe(-20000000)
  })
  it('每一笔开销都单独区分零与待核', () => {
    for (const [key] of expenseFields) {
      for (const v of ['', '-1', 'NaN', '1e6']) {
        const result = run({ [key]: v }).report
        expect(result.additional).toBeNull()
        expect(result.delay.gap).toBe(100000)
        expect(result.delay.increment).toBeNull()
      }
    }
    expect(run({ data: '0', model: '0', notice: '0', infra: '0' }).report.delay.increment).toBe(100000)
  })
  it('金额按分读取，拒绝分以下、分组歧义、超范围及指数形式', () => {
    expect(amount(' +0.01 ')).toBe(1)
    expect(amount('−1.1', true)).toBe(-110)
    expect(amount('-0.00', true)).toBe(0)
    expect(amount('9999999999.99')).toBe(999999999999)
    for (const v of [' ', '-0', '0.001', '9.', '15,000.00', '1e2', '10000000000', '++1', '--2', '123元'])
      expect(amount(v)).toBeNull()
  })
})
