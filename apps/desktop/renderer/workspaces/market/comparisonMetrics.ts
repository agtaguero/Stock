import type { Detail } from '@stock/contracts'
import { AFTERNOON, CLOSE, MORNING_END, OPEN, change, seconds } from '@stock/charts'

// Match the stock's cumulative volume to elapsed trading time. The chart
// compresses lunch for navigation, but lunch contributes no traded seconds.
export function comparisonMetrics(item: Detail, at: string) {
  const clock = seconds(at)
  const elapsed =
    Math.max(0, Math.min(clock, MORNING_END) - OPEN) + Math.max(0, Math.min(clock, CLOSE) - AFTERNOON)
  const total = MORNING_END - OPEN + CLOSE - AFTERNOON
  const daily = item.comparison
  const { price, prevClose } = item.quote
  const positive = (n: number | null | undefined): n is number =>
    typeof n === 'number' && Number.isFinite(n) && n > 0
  const changeFrom = (previous?: number | null) =>
    positive(price) && positive(previous) ? change(price, previous) : null
  const volumeRatio =
    positive(daily?.averageVolume5) &&
    elapsed > 0 &&
    Number.isSafeInteger(item.volume) &&
    item.volume >= 0
      ? (item.volume * total) / (daily.averageVolume5 * elapsed)
      : null
  return {
    today: changeFrom(prevClose),
    five: changeFrom(daily?.close5),
    twenty: changeFrom(daily?.close20),
    volumeRatio,
    toLimit:
      positive(price) && positive(item.limitUp) && price <= item.limitUp
        ? change(item.limitUp, price)
        : null,
  }
}
