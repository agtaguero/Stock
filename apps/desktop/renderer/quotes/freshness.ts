import type { QuoteFreshness } from '@stock/contracts'
import { integer, readQuoteFile } from './fileReport'

export type Profile = QuoteFreshness['profiles'][number]
export type Slice = Profile['total']
export type Ages = Slice['age_us']

export const failures = ['absent', 'stale', 'halted', 'incomplete', 'conflict'] as const
const counts = ['fresh', ...failures] as const
const thresholds = [
  [1, 5],
  [5, 10],
  [30, 30],
] as const
const quantiles = ['p50', 'p95', 'p99', 'maximum'] as const

export function fields(entry: unknown, names: readonly string[]) {
  return (
    entry !== null &&
    typeof entry === 'object' &&
    !Array.isArray(entry) &&
    Object.keys(entry).length === names.length &&
    names.every(name => Object.hasOwn(entry, name))
  )
}

function ages(value: Ages, samples: number, fresh?: number, limit = 0) {
  if (!samples) return value === null
  if (!fields(value, ['count', ...quantiles]) || !value || value.count !== samples) return false
  let low = 0
  return quantiles.every((name, k) => {
    const next = value[name]
    if (!integer(next, low, 7200 * 1e6)) return false
    low = next
    const rank = Math.ceil(([50, 95, 99, 100][k] * samples) / 100)
    return fresh === undefined || rank <= fresh === next <= limit * 1e6
  })
}

function bucket(row: Slice, expected: number, limit: number) {
  if (
    !fields(row, ['due', ...counts, 'longest', 'age_us']) ||
    row.due !== expected ||
    !counts.every(key => integer(row[key], 0, expected)) ||
    counts.reduce((n, key) => n + row[key], 0) !== expected
  )
    return false
  const missed = expected - row.fresh
  return (
    integer(row.longest, missed > 0 ? 1 : 0, missed) &&
    ages(row.age_us, row.fresh + row.stale, row.fresh, limit)
  )
}

function validProfile(p: Profile, index: number) {
  const [step, limit] = thresholds[index]
  if (
    !fields(p, ['step', 'limit', 'total', 'spans']) ||
    p.step !== step ||
    p.limit !== limit ||
    !Array.isArray(p.spans) ||
    p.spans.length !== 16 ||
    !bucket(p.total, 14220 / step, limit)
  )
    return false
  const all = Array.from(p.spans)
  if (
    !all.every((s, k) => bucket(s, (k === 15 ? 720 : 900) / step, limit) && s.longest <= p.total.longest)
  )
    return false
  return (
    counts.every(key => all.reduce((n, span) => n + span[key], 0) === p.total[key]) &&
    p.total.longest <= 7200 / step &&
    (p.total.age_us?.maximum ?? 0) === Math.max(...all.map(s => s.age_us?.maximum ?? 0))
  )
}

export function validFreshness(value: unknown, mode: QuoteFreshness['mode']): value is QuoteFreshness {
  if (
    !fields(value, [
      'mode',
      'rows',
      'placed',
      'outside',
      'undated',
      'late',
      'tied',
      'reference_conflict',
      'receipt_us',
      'profiles',
      'permission_granted',
      'observation_days',
    ])
  )
    return false
  const a = value as QuoteFreshness
  return (
    a.mode === mode &&
    a.permission_granted === false &&
    a.observation_days === 0 &&
    typeof a.reference_conflict === 'boolean' &&
    integer(a.rows, 1, 20000) &&
    [a.placed, a.outside, a.undated].every(n => integer(n, 0, a.rows)) &&
    a.placed + a.outside + a.undated === a.rows &&
    integer(a.late, 0, a.placed) &&
    integer(a.tied, 0, a.placed) &&
    a.tied !== 1 &&
    (a.receipt_us === null ||
      (integer(a.receipt_us?.count, 1, a.placed) && ages(a.receipt_us, a.receipt_us.count))) &&
    Array.isArray(a.profiles) &&
    a.profiles.length === 3 &&
    Array.from(a.profiles).every(validProfile)
  )
}

export async function inspectFreshness(file: File | null, active: { current: boolean }) {
  if (!active.current) return
  const bytes = file ? await readQuoteFile(file) : null
  if (!active.current) return
  const result = bytes
    ? await window.guanchao.dailyQuoteFreshness(bytes)
    : await window.guanchao.dailyQuoteFreshnessSample()
  if (!active.current) return
  if (!validFreshness(result, file ? 'local' : 'synthetic'))
    throw new Error('时效报告不完整或与所选来源不符，请重新核对。')
  return result
}

function clock(minute: number) {
  return String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0')
}

export function spanLabel(i: number, short = false) {
  const minute = i < 8 ? 570 + i * 15 : 780 + (i - 8) * 15
  return short ? clock(minute) : clock(minute) + ' – ' + clock(minute + (i === 15 ? 12 : 15))
}

export function seconds(us: number | undefined) {
  if (us === undefined) return '—'
  return (
    String(Math.floor(us / 1e6)) +
    (us % 1e6
      ? '.' +
        String(us % 1e6)
          .padStart(6, '0')
          .replace(/0+$/, '')
      : '') +
    ' 秒'
  )
}

export function percent({ fresh, due }: Slice) {
  return (Math.round((fresh * 10000) / due) / 100).toFixed(2) + '%'
}
