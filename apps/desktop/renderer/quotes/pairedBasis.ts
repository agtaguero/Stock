import {
  isSessionPair,
  shanghaiStamp,
  type LongHistory,
  type PairQuery,
  type AdjustedHistory,
} from '@stock/contracts'
import { forward, longCutoff } from './longHistory'
import { adjustedGap } from './ratioBreaks'

const fields = ['open', 'high', 'low', 'last'] as const
const good = (v: number) => Number.isFinite(v) && v >= 1e-6 && v < 1e9 && Math.round(v * 1e6) / 1e6 === v
function full(bar: AdjustedHistory['bars'][number]) {
  return (
    fields.every(k => good(bar[k])) &&
    bar.low <= Math.min(bar.open, bar.last) &&
    bar.high >= Math.max(bar.open, bar.last)
  )
}

// A price is eligible only if the three requests cover the exact same dates
// before the earliest request. Never line up bars by their array positions.
export function pairedBasis(q: PairQuery, raw: LongHistory, ratio: LongHistory, other: AdjustedHistory) {
  const before = longCutoff(raw, ratio)
  if (
    forward(raw) ||
    !forward(ratio) ||
    !isSessionPair(q, before) ||
    q.symbol !== raw.symbol ||
    q.symbol !== other.symbol ||
    other.source !== 'ashareapi/kline' ||
    other.scope !== 'personal-display' ||
    other.basis !== 'forward-per-guide' ||
    ![other.requestedAt, other.receivedAt, other.checkedAt].every(Number.isSafeInteger) ||
    other.requestedAt < Math.max(raw.checkedAt, ratio.checkedAt) ||
    other.requestedAt > other.receivedAt ||
    other.receivedAt > other.checkedAt ||
    other.checkedAt >= Date.UTC(10000, 0, 1) - 28800000 ||
    q.end >= shanghaiStamp(other.requestedAt).slice(0, 10) ||
    !Array.isArray(other.bars) ||
    other.bars.length !== 2 ||
    other.bars[0]?.date !== q.end ||
    other.bars[1]?.date !== q.start ||
    !other.bars.every(full)
  )
    throw Error('无法核对这两天的价格口径。')
  const counts = { equal: 0, half: 0, one: 0, larger: 0, rounded: 0, raw: 0 }
  const dates = other.bars.map(bar => {
    const a = raw.bars.find(v => v.date === bar.date)
    const b = ratio.bars.find(v => v.date === bar.date)
    if (!a || !b) throw Error('两份历史日线没有覆盖所选日期。')
    const items = fields.map(field => {
      const gap = adjustedGap(bar[field], b[field])
      counts[gap.band]++
      if (gap.rounded) counts.rounded++
      if (a[field] === bar[field]) counts.raw++
      return { field, other: bar[field], original: a[field], ratio: b[field], ...gap }
    })
    return { date: bar.date, items }
  })
  return { dates, counts }
}
