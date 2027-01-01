import { compareUnits } from './quoteUnits'
import type { OnlineQuote, StockSnapshot } from '@stock/contracts'

export function snapshotUpdate(s: StockSnapshot, symbol: string, prior?: StockSnapshot) {
  if (s.source !== 'wmshare/snapshot' || s.symbol !== symbol || (prior && prior.symbol !== symbol))
    return '快照代码或来源不符。'
  if (
    s.requestedAt > s.receivedAt ||
    s.receivedAt > s.checkedAt ||
    (prior && s.requestedAt < prior.checkedAt)
  )
    return '请核对本机时间。'
  if (prior && s.date < prior.date) return '快照日期早于上次记录。'
  return ''
}

export function snapshotReview(s: StockSnapshot, q?: OnlineQuote) {
  if (!q || q.symbol !== s.symbol || q.evidence.source !== 'ashareapi/quote') return null
  const days = q.bars.filter(b => b.date === s.date)
  if (days.length !== 1) return null
  const [d] = days
  return {
    price: compareUnits(s.closeFen, d.last),
    volume: compareUnits(s.shares, d.lots),
    amount: compareUnits(s.amountFen, d.amount),
    latest: d.date === q.bars[0].date,
    delayed: q.stale || q.degraded,
    requestOnly: q.evidence.identity === 'request-only',
  }
}
