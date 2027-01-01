import { type Point } from './minuteReview'

const spans = [1, 5, 15, 30] as const
export const outcome = {
  day: '超出当日',
  lunch: '午休空段',
  origin: '起点缺行',
  target: '终点缺行',
  absent: '首尾都缺',
  ready: '可比',
}
export type OffsetState = keyof typeof outcome

export function minuteOffsets(points: readonly (Point | null)[], from: number) {
  if (!Number.isSafeInteger(from) || from < 0 || from > 240 || points.length !== 241)
    throw new RangeError('请在本日的 241 格中选择一个分钟')
  const start = points[from]?.bar
  const time = from < 120 ? 570 + from : 780 + from - 120
  return spans.map(wait => {
    const value = time + wait
    const label =
      String(Math.floor(value / 60)).padStart(2, '0') + ':' + String(value % 60).padStart(2, '0')
    const slot =
      (value >= 690 && value < 780) || value > 900
        ? null
        : value >= 780
          ? value - 780 + 120
          : value - 570
    const end = slot === null ? undefined : points[slot]?.bar
    const state: OffsetState =
      value > 900
        ? 'day'
        : slot === null
          ? 'lunch'
          : !start
            ? !end
              ? 'absent'
              : 'origin'
            : !end
              ? 'target'
              : 'ready'
    const change = start && end ? end.closeFen - start.closeFen : null
    let gaps = 0,
      drops = 0
    if (slot !== null) {
      for (let at = from + 1; at <= slot; at++) {
        const current = points[at],
          previous = points[at - 1]
        if (!current && at < slot) gaps++
        // Never infer changes across a missing timestamp.
        if (
          previous &&
          current &&
          (current.bar.amountFen < previous.bar.amountFen || current.bar.shares < previous.bar.shares)
        )
          drops++
      }
    }
    const volume =
      !gaps && !drops && start && end
        ? { shares: end.shares - start.shares, amountFen: end.amountFen - start.amountFen }
        : null
    return { wait, slot, label, state, end, change, gaps, drops, volume }
  })
}
