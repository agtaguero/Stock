import type { DailyPoint, DailySeries } from '@stock/contracts'

export const measures = [
  ['openFen', '开盘（元）'],
  ['highFen', '最高（元）'],
  ['lowFen', '最低（元）'],
  ['closeFen', '收盘（元）'],
  ['preCloseFen', '前收（元）'],
  ['volumeShares', '成交股数'],
  ['amountFen', '成交额（元）'],
] as const
export const findings = {
  equal: '完全一致',
  different: '数值不同',
  partial: '有缺项',
  missing: '无当日记录',
  outside: '超出对照页',
}
type Finding = keyof typeof findings

// Match by security AND exchange day. Neither a previous close nor the next
// trading day can stand in for a missing point. Keep absent values unknown.
export function reconcile(
  primary: DailyPoint[],
  other: Pick<DailySeries, 'symbol' | 'points' | 'more'>,
) {
  const dates = new Map(other.points.map(row => [row.date, row]))
  const first = other.points[0]?.date
  const counts: Record<Finding, number> = { equal: 0, different: 0, partial: 0, missing: 0, outside: 0 }
  const rows = primary.map((row, index) => {
    const candidate = dates.get(row.date)
    const same = other.symbol === row.symbol
    const peer = same && candidate?.symbol === row.symbol ? candidate : undefined
    const fields = measures.map(([key, label]) => {
      const left = row[key]
      const right = peer?.[key] ?? null
      const state = left === null || right === null ? 'partial' : left === right ? 'equal' : 'different'
      return { key, label, left, right, state }
    })
    const state: Finding = !peer
      ? same && other.more && first && row.date < first
        ? 'outside'
        : 'missing'
      : fields.some(f => f.state === 'different')
        ? 'different'
        : fields.some(f => f.state === 'partial')
          ? 'partial'
          : 'equal'
    counts[state]++
    return { index, date: row.date, revision: row.revision, peer, fields, state }
  })
  return { counts, rows }
}
