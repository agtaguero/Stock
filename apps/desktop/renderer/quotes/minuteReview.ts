import type { ArchivedMinute, MinuteArchive, OnlineQuote, MinuteQuality } from '@stock/contracts'

export const minuteLabels: Record<MinuteQuality, string> = {
  sampled: '采样',
  repaired: '修补',
  exact: '来源标精确',
  sealed: '封存',
  unknown: '未标明',
}

export function minuteTime(slot: number) {
  const n = slot < 120 ? 570 + slot : 780 + slot - 120
  return String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0')
}

function scale(n: number | null) {
  if (n === null) return null
  const cents = Math.round(n * 100)
  return Number.isSafeInteger(cents) && cents / 100 === n ? cents : null
}

export type Point = {
  bar: ArchivedMinute
  // Includes neither side of a time gap, the lunch break or a reset.
  delta: { shares: number; amountFen: number } | null
  reason: '首条' | '午休' | '缺前项' | '累计回退' | null
}

export function reviewMinutes(quote: OnlineQuote, archive: MinuteArchive) {
  if (
    archive.symbol !== quote.symbol ||
    archive.source !== 'wmshare/min_bars' ||
    archive.requestedAt < quote.evidence.checkedAt ||
    archive.receivedAt < archive.requestedAt ||
    archive.checkedAt < archive.receivedAt ||
    archive.bars.length < 1
  )
    return null
  const day = quote.bars.find(b => b.date === archive.date)
  if (!day) return null
  const points = Array<Point | null>(241).fill(null)
  const quality: Record<MinuteQuality, number> = {
    sampled: 0,
    repaired: 0,
    exact: 0,
    sealed: 0,
    unknown: 0,
  }
  let prior: ArchivedMinute | undefined
  let falls = 0,
    deltas = 0,
    spreads = 0
  let low = Infinity,
    high = -Infinity,
    top = 0
  for (const b of archive.bars) {
    if (
      !Number.isInteger(b.slot) ||
      b.slot < 0 ||
      b.slot >= points.length ||
      (prior && b.slot <= prior.slot)
    )
      return null
    const reversed = prior && (b.shares < prior.shares || b.amountFen < prior.amountFen)
    if (reversed) falls++
    const reason = !prior
      ? '首条'
      : reversed
        ? '累计回退'
        : b.slot === 120
          ? '午休'
          : prior.slot + 1 !== b.slot
            ? '缺前项'
            : null
    const delta =
      prior && !reason
        ? { shares: b.shares - prior.shares, amountFen: b.amountFen - prior.amountFen }
        : null
    if (delta) {
      deltas++
      top = Math.max(top, delta.shares)
    }
    points[b.slot] = { bar: b, delta, reason }
    quality[b.quality]++
    if (b.spread) spreads++
    low = Math.min(low, b.spread?.lowFen ?? b.closeFen)
    high = Math.max(high, b.spread?.highFen ?? b.closeFen)
    prior = b
  }
  const start = points[0]?.bar.spread?.openFen ?? null
  const end = points[240]?.bar
  const shares = scale(day.lots),
    amount = scale(day.amount)
  const expected = scale(day.last)
  const inRange = low >= Math.round(day.low * 100) && high <= Math.round(day.high * 100)
  const reasons = [
    !end ? '缺 15:00 收盘格' : null,
    end && end.closeFen !== expected ? '收盘价不同' : null,
    !shares ? '日线手数不足或精度不明' : end && end.shares !== shares ? '累计股数不同' : null,
    !inRange ? '分钟价超出日线范围' : null,
  ].filter((s): s is string => !!s)
  const rows = [
    ['首开', start, scale(day.open)],
    ['最高', high, scale(day.high)],
    ['最低', low, scale(day.low)],
    ['收盘', end?.closeFen ?? null, expected],
    ['股数', end?.shares ?? null, shares],
    ['金额', end?.amountFen ?? null, amount],
  ] as const
  return {
    points,
    quality,
    spreads,
    falls,
    deltas,
    top,
    low,
    high,
    rows,
    reasons,
    missing: points.length - archive.bars.length,
    amountMissing: amount === null,
    extraPrecision: day.amount != null && amount === null,
  }
}
export type MinuteReview = NonNullable<ReturnType<typeof reviewMinutes>>
