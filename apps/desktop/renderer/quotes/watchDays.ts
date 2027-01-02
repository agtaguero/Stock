import type { Strip } from './groupDays'

export type Window = { start: number; end: number }

// Both endpoints count. Even a session missing from *every* response still takes
// up a position. Never slide a symbol independently to an available price.
export function latestCommon({ days }: Strip): Window | null {
  let end = -1
  for (let i = days.length - 1; i >= 0; i--) {
    if (days[i].counts.missing) continue
    if (end >= 0) return { start: i, end }
    end = i
  }
  return null
}

export function interval(strip: Strip, { start, end }: Window) {
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    start >= end ||
    end >= strip.days.length
  )
    throw Error('请选择两个不同的计划开市日')
  const days = strip.days.slice(start, end + 1)
  // Exact displayed percentages come from dayChange. The continuous ratio is
  // just for plotting. Compute the difference in fen before projecting it.
  let peak = 0
  const rows = days[0].cells.map(({ symbol }, index) => {
    const prices = days.map(day => day.cells[index].bar?.last ?? null)
    const first = prices[0]
    const last = prices[prices.length - 1]
    const gap = prices.filter(p => p === null).length
    const base = first === null ? null : Math.round(first * 100)
    const points = prices.map(price => {
      if (base === null || price === null) return null
      const ratio = (Math.round(price * 100) - base) / base
      peak = Math.max(peak, Math.abs(ratio))
      return ratio
    })
    return { symbol, prices, points, first, last, gap }
  })
  const common = days.filter(d => !d.counts.missing).length
  const paired = rows.filter(r => r.first !== null && r.last !== null).length
  return { days, rows, peak, common, paired }
}
