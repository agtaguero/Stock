import type { JointClocks, QuoteFreshness } from '@stock/contracts'
import { checkQuoteFile, integer, readQuoteFile } from './fileReport'
import { fields, type Slice, validFreshness } from './freshness'

type Profile = JointClocks['profiles'][number]
export type Joint = Profile['total']
export const classes = [
  'neither',
  'left_only',
  'right_only',
  'different_reference',
  'left_newer',
  'right_newer',
  'price_difference',
  'equal',
] as const

export function jointCounts(row: Joint) {
  const aligned = row.price_difference + row.equal
  const both = aligned + row.different_reference + row.left_newer + row.right_newer
  return { aligned, both }
}

function validRow(row: Joint, left: Slice, right: Slice, total = false) {
  const due = left.due
  if (
    !fields(row, [...classes, 'longest']) ||
    !classes.every(key => integer(row[key], 0, due)) ||
    classes.reduce((sum, key) => sum + row[key], 0) !== due
  )
    return false
  const { both } = jointCounts(row)
  // A run may continue across quarters but cannot bridge lunch.
  const minGap = Math.ceil(row.neither / (due - row.neither + (total ? 2 : 1)))
  return (
    left.fresh === both + row.left_only &&
    right.fresh === both + row.right_only &&
    integer(row.longest, minGap, Math.min(row.neither, left.longest, right.longest))
  )
}

function validProfile(p: Profile, index: number, left: QuoteFreshness, right: QuoteFreshness) {
  const a = left.profiles[index],
    b = right.profiles[index]
  if (
    !fields(p, ['step', 'total', 'spans']) ||
    p.step !== a.step ||
    !validRow(p.total, a.total, b.total, true) ||
    !Array.isArray(p.spans) ||
    p.spans.length !== 16
  )
    return false
  const spans = Array.from(p.spans)
  if (!spans.every((row, i) => validRow(row, a.spans[i], b.spans[i]) && row.longest <= p.total.longest))
    return false
  const missing = (start: number) => spans.slice(start, start + 8).reduce((n, row) => n + row.neither, 0)
  return (
    classes.every(k => spans.reduce((n, row) => n + row[k], 0) === p.total[k]) &&
    p.total.longest <= Math.max(missing(0), missing(8))
  )
}

export function validJoint(value: unknown, mode: QuoteFreshness['mode']): value is JointClocks {
  if (!fields(value, ['left', 'right', 'profiles'])) return false
  const result = value as JointClocks
  return (
    validFreshness(result.left, mode) &&
    validFreshness(result.right, mode) &&
    Array.isArray(result.profiles) &&
    result.profiles.length === 3 &&
    Array.from(result.profiles).every((p, i) => validProfile(p, i, result.left, result.right))
  )
}

export async function inspectJoint(files: readonly [File, File] | null, active: { current: boolean }) {
  if (!active.current) return
  let result: unknown
  if (files) {
    files.forEach(checkQuoteFile)
    const a = await readQuoteFile(files[0])
    if (!active.current) return
    const b = await readQuoteFile(files[1])
    if (!active.current) return
    result = await window.guanchao.dailyJointClocks(a, b)
  } else {
    result = await window.guanchao.dailyJointClocksSample()
  }
  if (!active.current) return
  if (!validJoint(result, files ? 'local' : 'synthetic'))
    throw new Error('两路时效的统计不完整或与分路计数不符，请重新核对。')
  return result
}
