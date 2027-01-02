import type { ArchivedMinute } from '@stock/contracts'
import type { Point } from './minuteReview'

type Extreme = { bar: ArchivedMinute; ties: number }

// The two endpoints are selected independently. Prices and increments always
// run forward in archive time, even when the user started at the later point.
export function minuteRange(points: readonly (Point | null)[], anchor: number, target: number) {
  if (
    points.length !== 241 ||
    ![anchor, target].every(n => Number.isInteger(n) && n >= 0 && n < points.length)
  )
    throw new RangeError('请在本日的 241 格中选择两个位置')
  const first = Math.min(anchor, target)
  const last = Math.max(anchor, target)
  const lunch = first < 120 && last >= 120
  const start = points[first]?.bar
  const end = points[last]?.bar
  const expected = last - first - Number(lunch)
  let high: Extreme | null = null,
    low: Extreme | null = null
  let visible = 0,
    drops = 0,
    valid = 0
  for (let i = first; i <= last; i++) {
    const point = points[i]
    if (!point) continue
    const { bar, delta, reason } = point
    if (!high || bar.closeFen > high.bar.closeFen) high = { bar, ties: 1 }
    else if (bar.closeFen === high.bar.closeFen) high.ties++
    if (!low || bar.closeFen < low.bar.closeFen) low = { bar, ties: 1 }
    else if (bar.closeFen === low.bar.closeFen) low.ties++
    // The first visible bar's incoming delta and any reset before it lie outside the range.
    if (visible && reason === '累计回退') drops++
    visible++
    const prev = points[i - 1]?.bar
    if (
      i > first &&
      i !== 120 &&
      prev &&
      !reason &&
      delta &&
      delta.shares >= 0 &&
      delta.amountFen >= 0 &&
      delta.shares === bar.shares - prev.shares &&
      delta.amountFen === bar.amountFen - prev.amountFen
    )
      valid++
  }
  const volume =
    !lunch && expected > 0 && expected === valid && start && end
      ? { shares: end.shares - start.shares, amountFen: end.amountFen - start.amountFen }
      : null
  return {
    first,
    last,
    reversed: anchor > target,
    lunch,
    elapsed: last - first + (lunch ? 90 : 0),
    start,
    end,
    change: start && end ? end.closeFen - start.closeFen : null,
    high,
    low,
    visible,
    missing: last - first + 1 - visible,
    drops,
    expected,
    valid,
    volume,
  }
}

export type MinuteRange = ReturnType<typeof minuteRange>
