import { ends, threeWeeks } from '../../apps/desktop/renderer/quotes/sessionPlan'

// Select one of two fixed samples per run. No date values or response content in logs.
export const sample = threeWeeks('2027-01-01')
export const control = threeWeeks('2026-09-30')

const labels = {
  open: '是否交易日',
  week: '本周最后交易日',
  month: '本月最后交易日',
  quarter: '本季最后交易日',
  year: '本年最后交易日',
} as const
type Tag = keyof typeof labels

export function auditCalendar(raw: unknown, range = sample) {
  const obj = raw as { ok?: unknown; endpoint?: unknown; structured?: Record<string, unknown>[] }
  const rows = Array.isArray(obj?.structured) ? obj.structured : []
  const result = {
    response: obj?.ok === true,
    endpoint: obj?.endpoint === 'trade-calendar',
    rows: rows.length,
    duplicates: 0,
    unrecognized: 0,
    inScope: 0,
    byWeek: [0, 0, 0],
    lastPart: 0,
    fields: 0,
    disagreements: { open: 0, week: 0, month: 0, quarter: 0, year: 0 },
  }
  const seen = new Set<string>()
  for (const row of rows) {
    const d = row?.['日期']
    if (typeof d !== 'string' || !range.includes(d)) {
      result.unrecognized++
      continue
    }
    if (seen.has(d)) {
      result.duplicates++
      continue
    }
    seen.add(d)
    result.byWeek[Math.floor(range.indexOf(d) / 7)]++
    if (d.slice(0, 7) !== range[0].slice(0, 7)) result.lastPart++
    result.inScope++
    const expected = ends(d)
    for (const k of Object.keys(labels) as Tag[]) {
      const f = row[labels[k]]
      if ((f !== '是' && f !== '否') || expected[k] === null) continue
      result.fields++
      if ((f === '是') !== expected[k]) result.disagreements[k]++
    }
  }
  const complete =
    result.response &&
    result.endpoint &&
    rows.length === 21 &&
    result.inScope === 21 &&
    result.fields === 105
  return { complete, ...result }
}
