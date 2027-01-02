import { quoteSession } from '@stock/contracts'
import { planned, shiftDay } from './sessionPlan'

export type Gap = { index: number; older: string; newer: string; missing: string[] | null }

// Only look strictly *between* two observations. No dates before listing or
// after the latest response. A missing report says nothing about suspension.
export function chartGaps(bars: readonly { date: string }[]) {
  const gaps: Gap[] = []
  const notes = new Map<number, string>()
  let absent = 0,
    unknown = 0
  const add = (i: number, text: string) => notes.set(i, (notes.get(i) ?? '') + '，' + text)
  for (let index = 0; index + 1 < bars.length; ++index) {
    const older = bars[index + 1].date,
      newer = bars[index].date
    let missing: string[] | null = []
    if (older >= newer || planned(older) !== true || planned(newer) !== true) missing = null
    else {
      for (let d = shiftDay(older, 1); d < newer; d = shiftDay(d, 1)) {
        const open = quoteSession(d)
        if (open === null) {
          missing = null
          break
        }
        if (open) missing.push(d)
      }
    }
    if (missing?.length === 0) continue
    gaps.push({ index, older, newer, missing })
    if (missing === null) unknown++
    else absent += missing.length
    const what = missing === null ? '日历待核' : '缺 ' + missing.length + ' 个计划开市日记录'
    add(index, '与 ' + older + ' 之间' + what)
    add(index + 1, '与 ' + newer + ' 之间' + what)
  }
  return { gaps, notes, absent, unknown }
}
