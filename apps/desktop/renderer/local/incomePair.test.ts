import { describe, expect, it } from 'vitest'
import {
  compareIncome,
  incomeNumber,
  matchingRows,
  reference,
  sameStatement,
  type Filing,
} from './incomePair'
const a: Filing = {
  line: 2,
  symbol: '300001.SZ',
  period: '2024-12-31',
  report: 1,
  industry: '1',
  announced: '2025-04-26',
  actual: '2025-04-26',
  update: '0',
  parent: '1234000',
  total: '1500000',
  minority: '266000',
  basic: '0.91',
  diluted: null,
  residual: '0',
}
const b = {
  ...a,
  line: 3,
  actual: '2025-04-29',
  update: '1',
  parent: '105.6',
  total: '132.200001',
  minority: '26.6',
  basic: '0.81',
  diluted: '0.8',
}

describe('two explicit income records', () => {
  it('never guesses currency or a missing value, even in one file', () => {
    const rows = compareIncome(a, b, '元', '', false)
    expect(rows.every(r => r.delta === null && !!r.reason)).toBe(true)
    expect(rows[0]).toMatchObject({
      left: '1234000',
      right: '105.6',
      unit: '原值',
      reason: '待确认单位',
    })
    expect(rows[4].reason).toBe('A 缺项')
    expect(compareIncome(b, a, '', '', true).map(r => r.delta)).toEqual([null, null, null, '0.1', null])
  })
  it('keeps per-share quantities separate from money and preserves signs', () => {
    const rows = compareIncome(a, b, '元', '万元', true)
    expect(rows.map(r => r.delta)).toEqual(['-178000', '-177999.99', '0', '-0.1', null])
    expect(rows[0]).toMatchObject({ unit: '元', left: '1234000', right: '1056000' })
    const reversed = compareIncome(a, b, '元', '万元', true, true)
    expect(reversed[0]).toMatchObject({ left: '1056000', right: '1234000', delta: '178000' })
    expect(reversed[4]).toMatchObject({ left: '0.8', right: null, reason: 'A 缺项' })
    expect(rows[3]).toMatchObject({ unit: '元/股', left: '0.91', right: '0.81' })
    expect(compareIncome(a, b, '元', '万元', false)[3].delta).toBeNull()
    expect(compareIncome(b, a, '万元', '元', true)[4].reason).toBe('B 缺项')
    expect(compareIncome(a, a, '元', '元', true)[4].reason).toBe('两边缺项')
  })
  it('preserves the full signed file precision at the largest permitted scale', () => {
    const lo = {
      ...a,
      parent: '-99999999999999999999.999999999999',
      total: '-0.000000000001',
      basic: '-0.000000000001',
    }
    const hi = { ...b, parent: '99999999999999999999.999999999999', total: '0', basic: '0.000000000001' }
    const rows = compareIncome(lo, hi, '亿元', '亿元', true)
    expect(rows[0].delta).toBe('19999999999999999999999999999.9998')
    expect(rows[1].delta).toBe('0.0001')
    expect(rows[3].delta).toBe('0.000000000002')
    expect(incomeNumber(rows[0].left)).toBe('-9,999,999,999,999,999,999,999,999,999.9999')
    expect(incomeNumber(null)).toBe('缺项')
    expect(
      compareIncome({ ...a, parent: '1.05' }, { ...b, parent: '1050000' }, '百万元', '元', false)[0]
        .delta,
    ).toBe('0')
    for (const parent of ['1e6', '0.0000000000001', '100000000000000000000'])
      expect(() => compareIncome({ ...a, parent }, b, '元', '元', true)).toThrow()
  })
  it('rejects conflicting identities and scopes before subtracting anything', () => {
    for (const change of [
      { symbol: '300002.SZ' },
      { report: 2 },
      { report: 6 },
      { industry: '2' },
      { period: '2025-03-31' },
    ]) {
      const other = { ...b, ...change }
      expect(sameStatement(a, other)).toBe(false)
      expect(() => compareIncome(a, other, '元', '元', true)).toThrow()
    }
    expect(sameStatement(a, { ...b, industry: null })).toBe(true)
  })
  it('uses the same strict date cutoff on both sides and keeps same-day candidates', () => {
    const missing = { ...a, line: 4, actual: null },
      twin = { ...b, line: 5, update: '0' }
    const file = {
      format: 'csv' as const,
      entries: [a, b, missing, twin, { ...b, report: 5 }],
      duplicates: 1,
    }
    expect(matchingRows(a, file, true, '')).toEqual([b, missing, twin])
    expect(matchingRows(a, file, false, '2025-04-29')).toEqual([a])
    expect(matchingRows(a, file, true, '2025-04-29')).toEqual([])
    expect(matchingRows(b, file, true, '2025-04-29')).toEqual([])
    expect(matchingRows(a, file, true, '2025-04-30')).toEqual([b, twin])
    expect(reference(a, 'csv')).toBe('CSV 第 2 行')
    expect(reference(a, 'json')).toBe('JSON 第 2 条')
  })
})

it('uses the explicit units on Chinese disclosure rows even if a caller proposes another unit', () => {
  const locked = { ...a, profit_unit: '元' as const, eps_unit: '元/股' as const }
  const revised = { ...b, profit_unit: '万元' as const, eps_unit: '元/股' as const }
  expect(compareIncome(locked, revised, '亿元', '元', false).map(r => r.delta)).toEqual([
    '-178000',
    '-177999.99',
    '0',
    '-0.1',
    null,
  ])
  expect(compareIncome(locked, b, '元', '', false).map(r => r.delta)).toEqual([
    null,
    null,
    null,
    null,
    null,
  ])
})
