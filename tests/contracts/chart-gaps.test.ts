import { expect, it } from 'vitest'
import { quoteSession } from '@stock/contracts'
import { chartGaps } from '../../apps/desktop/renderer/quotes/chartGaps'
const gaps = (...days: string[]) => chartGaps(days.map(date => ({ date })))

it('reports only missing sessions between the actual bars, in both cursor directions', () => {
  const result = gaps('2027-01-05', '2026-12-30', '2026-12-28', '2026-12-25')
  expect(result.gaps).toEqual([
    { index: 0, older: '2026-12-30', newer: '2027-01-05', missing: ['2026-12-31', '2027-01-04'] },
    { index: 1, older: '2026-12-28', newer: '2026-12-30', missing: ['2026-12-29'] },
  ])
  expect([result.absent, result.unknown]).toEqual([3, 0])
  expect(result.notes.get(1)).toMatch(/2027-01-05.*缺 2 .*2026-12-28.*缺 1 /)
  expect(result.notes.has(3)).toBe(false)
  expect(gaps('2026-02-24', '2026-02-13').gaps).toEqual([])
  expect(gaps('2026-12-31').gaps).toEqual([])
  expect(gaps().gaps).toEqual([])
})

it('never treats an uncovered boundary, invalid date, closed endpoint or bad ordering as a missing session', () => {
  for (const dates of [
    ['2028-01-06', '2027-12-31'],
    ['2026-01-01', '2025-12-31'],
    ['2027-01-05', '2024-01-05'],
    ['2026-02-30', '2026-02-11'],
    ['2026-02-13', '2026-02-13'],
    ['2026-02-13', '2026-02-24'],
  ]) {
    const result = gaps(...dates)
    expect(result).toMatchObject({ absent: 0, unknown: 1, gaps: [{ missing: null }] })
    expect(result.notes.get(0)).toContain('日历待核')
  }
})

it('reconstructs only omitted observations across every pair of adjacent sessions in all three published years', () => {
  const dates = Array.from({ length: 1095 }, (_, i) =>
    new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10),
  ).filter(d => quoteSession(d))
  for (let i = 0; i < dates.length - 1; i++) expect(gaps(dates[i + 1], dates[i]).gaps).toEqual([])
  for (let size = 2; size <= 30; size++) {
    const sparse = Array.from(
      { length: size },
      (_, j) => dates[Math.floor((j * (dates.length - 1)) / (size - 1))],
    )
    const sample = gaps(...sparse.slice().reverse())
    const expected = dates.filter(d => !sparse.includes(d))
    expect(sample.absent).toBe(expected.length)
    expect(sample.gaps.reverse().flatMap(g => g.missing)).toEqual(expected)
  }
})
