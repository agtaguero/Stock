import { describe, it, expect } from 'vitest'
import {
  ends,
  lagSessions,
  nearby,
  planned,
  shiftDay,
  threeWeeks,
  validDay,
} from '../../apps/desktop/renderer/quotes/sessionPlan'
import { auditCalendar, sample, windows } from '../platform/calendar-count'

const reference = [
  '2026-12-21',
  '2026-12-22',
  '2026-12-23',
  '2026-12-24',
  '2026-12-25',
  '2026-12-28',
  '2026-12-29',
  '2026-12-30',
  '2026-12-31',
  '2027-01-04',
  '2027-01-05',
  '2027-01-06',
  '2027-01-07',
  '2027-01-08',
]
describe('市场计划开市日，不按机器所在地区切换', () => {
  it('保留完整的三周，年末同为四种末日', () => {
    expect(sample).toHaveLength(21)
    expect(sample[0]).toBe('2026-12-21')
    expect(sample.at(-1)).toBe('2027-01-10')
    expect(sample.filter(planned)).toEqual(reference)
    expect(ends('2026-12-31')).toEqual({
      open: true,
      week: true,
      month: true,
      quarter: true,
      year: true,
    })
    expect(ends('2027-01-01')).toEqual({
      open: false,
      week: false,
      month: false,
      quarter: false,
      year: false,
    })
    expect(nearby('2027-01-03', -1)).toBe('2026-12-31')
    expect(nearby('2026-12-31', 1)).toBe('2027-01-04')
  })
  it('节前节后跳过周末和休市，周末调休也不开市', () => {
    expect(nearby('2027-02-04', 1)).toBe('2027-02-15')
    expect(nearby('2027-02-14', -1)).toBe('2027-02-04')
    expect(ends('2027-02-04').week).toBe(true)
    expect(ends('2027-09-30')).toEqual({
      open: true,
      week: true,
      month: true,
      quarter: true,
      year: false,
    })
    expect(planned('2027-10-09')).toBe(false)
  })
  it('不外推计划，日期范围外的周末也标未知', () => {
    expect(nearby('2025-01-01', -1)).toBeNull()
    expect(nearby('2027-12-31', 1)).toBeNull()
    expect(ends('2027-12-31').year).toBeNull()
    expect(planned('2028-01-01')).toBeNull()
    expect(planned('2024-12-29')).toBeNull()
    expect(validDay('2024-02-29')).toBe(true)
    expect(shiftDay('2024-02-28', 1)).toBe('2024-02-29')
  })
  for (const d of [
    '2026-02-29',
    '2027-5-1',
    '2027-01-01T00:00:00Z',
    '2027-20-01',
    '1900-02-29',
    'x',
    '',
  ])
    it('拒绝 ' + d, () => {
      expect(validDay(d)).toBe(false)
      expect(planned(d)).toBeNull()
      expect(threeWeeks(d)).toEqual([])
    })
  for (const [a, b, n] of [
    ['2026-12-31', '2027-01-01', 0],
    ['2026-12-31', '2027-01-04', 0],
    ['2026-12-31', '2027-01-05', 1],
    ['2026-12-29', '2027-01-02', 2],
    ['2027-02-04', '2027-02-15', 0],
    ['2027-02-15', '2027-02-15', 0],
    ['2027-01-04', '2027-01-03', null],
    ['2027-01-01', '2027-01-05', null],
    ['2027-12-30', '2028-01-04', null],
    ['2024-12-31', '2025-01-03', null],
  ] as const)
    it(a + ' 至 ' + b + ' 只算中间的计划开市日', () => expect(lagSessions(a, b)).toBe(n))
})

function reports() {
  const end = '2026-12-31'
  return {
    ok: true,
    endpoint: 'trade-calendar',
    structured: sample.map(d => ({
      日期: d,
      是否交易日: reference.includes(d) ? '是' : '否',
      本周最后交易日: ['2026-12-25', end, '2027-01-08'].includes(d) ? '是' : '否',
      本月最后交易日: d === end ? '是' : '否',
      本季最后交易日: d === end ? '是' : '否',
      本年最后交易日: d === end ? '是' : '否',
    })),
  }
}

describe('匿名日历只核对固定区间的五项标志', () => {
  it('单独复核元旦起十天需要 50 项，不能用上年或整段回包补缺', () => {
    const r = reports()
    expect(auditCalendar(r, 'CAL_JANUARY').complete).toBe(false)
    r.structured = r.structured.slice(-10)
    expect(windows.CAL_JANUARY).toEqual(r.structured.map(x => x.日期))
    expect(auditCalendar(r, 'CAL_JANUARY')).toMatchObject({
      complete: true,
      fields: 50,
      byWeek: [3, 7, 0],
      lastPart: 0,
      disagreements: { open: 0, week: 0, month: 0, quarter: 0, year: 0 },
    })
    expect(auditCalendar(r, 'CAL_BASELINE')).toMatchObject({
      complete: false,
      unrecognized: 10,
      fields: 0,
    })
    expect(auditCalendar(r).complete).toBe(false)
    r.structured.pop()
    expect(auditCalendar(r, 'CAL_JANUARY')).toMatchObject({ complete: false, fields: 45 })
    r.structured = []
    expect(auditCalendar(r, 'CAL_JANUARY')).toMatchObject({ complete: false, fields: 0, rows: 0 })
  })
  it('2026 同期按自然周和上一年自己的休市安排核对，不打印字段原文', () => {
    const r = reports()
    r.structured = r.structured
      .slice(-10)
      .map((x, i) => ({
        ...x,
        日期: windows.CAL_BASELINE[i],
        是否交易日: i >= 4 && i <= 8 ? '是' : '否',
        本周最后交易日: i === 8 ? '是' : '否',
      }))
    expect(auditCalendar(r, 'CAL_BASELINE')).toMatchObject({
      complete: true,
      fields: 50,
      byWeek: [4, 6, 0],
      disagreements: { open: 0, week: 0, month: 0, quarter: 0, year: 0 },
    })
    r.structured[6].本周最后交易日 = 'PRIVATE'
    expect(auditCalendar(r, 'CAL_BASELINE')).toMatchObject({ complete: false, fields: 49 })
    expect(JSON.stringify(auditCalendar(r, 'CAL_BASELINE'))).not.toContain('PRIVATE')
  })
  it('不受行顺序影响，缺行、重复和未知日期拒绝', () => {
    const r = reports()
    r.structured.reverse()
    expect(auditCalendar(r)).toMatchObject({
      complete: true,
      fields: 105,
      disagreements: { open: 0, week: 0, month: 0, quarter: 0, year: 0 },
    })
    r.structured[4].日期 = '2024-12-25'
    expect(auditCalendar(r)).toMatchObject({ complete: false, unrecognized: 1 })
    r.structured[4] = r.structured[3]
    expect(auditCalendar(r)).toMatchObject({ complete: false, duplicates: 1 })
    r.structured.pop()
    expect(auditCalendar(r).complete).toBe(false)
  })
  it('拒绝截断和混入的文本，业务差异按项列出', () => {
    const r = reports()
    r.structured[0].是否交易日 = '否'
    r.structured[10].本季最后交易日 = '否'
    expect(auditCalendar(r)).toMatchObject({
      complete: true,
      disagreements: { open: 1, quarter: 1, week: 0, month: 0, year: 0 },
    })
    r.structured[0].是否交易日 = 'PRIVATE'
    expect(auditCalendar(r)).toMatchObject({ complete: false, fields: 104 })
    expect(JSON.stringify(auditCalendar(r))).not.toContain('PRIVATE')
    for (const x of [null, [], {}, 'bad', { ...reports(), ok: 1 }, { ...reports(), endpoint: 'other' }])
      expect(auditCalendar(x).complete).toBe(false)
  })
})
