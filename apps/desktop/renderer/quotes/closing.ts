import { indices, shanghaiStamp, type ClosingMarket, type DailyHistory } from '@stock/contracts'

type Trade = Extract<ClosingMarket, { kind: 'trade' }>
const day = (stamp: number) => shanghaiStamp(stamp).slice(0, 10)

export function updateIssue(old: ClosingMarket[], incoming: ClosingMarket) {
  if (old.some(r => r.checkedAt > incoming.requestedAt)) return '本机时钟倒退。'
  const previous = old.find(r => r.kind === incoming.kind)
  if (previous) {
    if (
      previous.sessionDate > incoming.sessionDate ||
      (previous.serviceDay && incoming.serviceDay && previous.serviceDay > incoming.serviceDay)
    )
      return '返回日期早于上次。'
    if (
      previous.sessionDate === incoming.sessionDate &&
      ((!previous.stale && incoming.stale) ||
        (!previous.degraded && incoming.degraded) ||
        (previous.serviceDay && !incoming.serviceDay))
    )
      return '同日记录的缓存、服务状态或日期依据变差。'
  }
  return ''
}

// Index points from the summary can carry one more decimal than the history service.
// Compare stated values, not presumed exchange ticks or rounded display strings.
export function checkClose(trade: Trade, series: DailyHistory[], now: number) {
  const index = series.find(r => r.kind === 'index')
  if (!index || index.kind !== 'index' || !Object.hasOwn(indices, index.symbol))
    return '在「指数对照」中查过上证指数或创业板指后，可在这里本机核对同一数据日的三项点位。'
  if (index.source !== 'tickflow-free/klines' || index.basis !== 'unadjusted-per-request')
    return '历史口径待核。'
  const name = indices[index.symbol]
  const target = trade.indices.find(v => v.name === name)
  if (!target) return '没有对应指数。'
  const period = trade.sessionDate
  if (
    [trade, index].some(
      q => now < q.checkedAt || q.receivedAt < q.requestedAt || q.checkedAt < q.receivedAt,
    )
  )
    return '本机时钟倒退，暂停比较。'
  if ([trade, index].some(q => q.degraded || q.stale)) return '含旧缓存或降级记录，暂停比较。'
  if (period >= day(trade.requestedAt) || period >= day(index.requestedAt))
    return '只比较两次请求发起日之前的历史记录。'
  const ref = index.bars.find(b => b.date === period)
  if (!ref) return name + '在 ' + period + ' 没有可对照的日线。'
  const entries = [
    ['收盘', target.close, ref.last],
    ['最高', target.high, ref.high],
    ['最低', target.low, ref.low],
  ] as const
  const rows = entries.map(([key, a, b]) => {
    const delta = Math.round(Number(a) * 10000) - Math.round(b * 10000)
    return {
      key,
      left: a,
      right: b.toFixed(3),
      delta: (delta > 0 ? '+' : '') + (delta / 10000).toFixed(4),
    }
  })
  return {
    symbol: index.symbol,
    requestedAt: index.requestedAt,
    name,
    period,
    rows,
    different: rows.filter(i => i.delta !== '0.0000').length,
  }
}
