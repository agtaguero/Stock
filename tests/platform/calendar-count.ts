import { ends, threeWeeks } from '../../apps/desktop/renderer/quotes/sessionPlan'

// Select one fixed sample per run. No date values or response content in logs.
export const sample = threeWeeks('2027-01-01')
const january = (year: 2026 | 2027) =>
  Array.from({ length: 10 }, (_, i) => year + '-01-' + String(i + 1).padStart(2, '0'))
export const windows = {
  CALENDAR: sample,
  CAL_CONTROL: threeWeeks('2026-09-30'),
  CAL_JANUARY: january(2027),
  CAL_BASELINE: january(2026),
} as const

const labels = {
  open: '是否交易日',
  week: '本周最后交易日',
  month: '本月最后交易日',
  quarter: '本季最后交易日',
  year: '本年最后交易日',
} as const
type Tag = keyof typeof labels

export function auditCalendar(raw: unknown, code: keyof typeof windows = 'CALENDAR') {
  const range = windows[code]
  const offset = (new Date(range[0]).getUTCDay() + 6) % 7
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
    result.byWeek[Math.floor((range.indexOf(d) + offset) / 7)]++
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
    rows.length === range.length &&
    result.inScope === range.length &&
    result.fields === range.length * Object.keys(labels).length
  return { complete, ...result }
}
