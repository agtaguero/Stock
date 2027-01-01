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

function compare(value: number | null, reference: number | null) {
  if (value == null || reference == null) return '缺项'
  const x = Math.round(reference * 100)
  if (!Number.isSafeInteger(x) || x / 100 !== reference) return '精度不同'
  return value === x ? '相同' : '不同'
}

export function snapshotReview(s: StockSnapshot, q?: OnlineQuote) {
  if (!q || q.symbol !== s.symbol || q.evidence.source !== 'ashareapi/quote') return null
  const days = q.bars.filter(b => b.date === s.date)
  if (days.length !== 1) return null
  const [d] = days
  return {
    price: compare(s.closeFen, d.last),
    volume: compare(s.shares, d.lots),
    amount: compare(s.amountFen, d.amount),
    latest: d.date === q.bars[0].date,
    delayed: q.stale || q.degraded,
    requestOnly: q.evidence.identity === 'request-only',
  }
}
