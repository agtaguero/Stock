import type { Bar, Period } from '@stock/contracts'
import { average } from './axis'

export interface CandleView {
  first: number
  count: number
}

export interface SavedView {
  count: number
  // A time anchors a historical view across backfills. null follows the newest visible bar.
  through: string | null
  reference: string | null
}

export const minimumCandles = 12
export const defaultCount = (period: Period, total: number) =>
  period === 'day' ? Math.min(80, total) : total

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max))

export function candleView(
  bars: Bar[],
  period: Period,
  saved?: SavedView,
  initialCount = defaultCount(period, bars.length),
): CandleView {
  const count = saved
    ? Math.min(bars.length, Math.max(minimumCandles, saved.count))
    : Math.min(bars.length, initialCount)
  let end = bars.length
  if (saved?.through) {
    // Missing end, e.g. library replacement or an earlier replay. Never ask for future bars.
    const found = bars.findIndex(b => b.time === saved.through)
    if (found >= 0) end = found + 1
  }
  return { first: Math.max(0, end - count), count }
}

export function shiftCandles(view: CandleView, total: number, step: number): CandleView {
  return {
    first: clamp(view.first + Math.round(step), 0, total - view.count),
    count: view.count,
  }
}

// Use the same half-open slot boundaries for hit testing, clicking and zoom.
// Rounding the *difference* of two continuous offsets can switch dates.
export function candleAt(count: number, fraction: number) {
  return clamp(Math.floor(count * fraction), 0, count - 1)
}

export function zoomCandles(view: CandleView, total: number, factor: number, anchor: number) {
  const count = Math.min(total, Math.max(minimumCandles, Math.round(view.count * factor)))
  const first = view.first + candleAt(view.count, anchor) - candleAt(count, anchor)
  return { first: clamp(first, 0, total - count), count }
}

// Optional indicators need up to N-1 earlier closes, including when panning back
// from a partial last bar. Never include the unseen right-hand tail in a readout.
export function visibleAverage(bars: Bar[], view: CandleView, days: number) {
  const start = Math.max(0, view.first - days + 1)
  const history = bars.slice(start, view.first + view.count)
  return average(history, days, false).slice(view.first - start)
}

export function parseView(text: string | null): SavedView | undefined {
  if (!text || text.length > 192) return
  const timestamp = (value: unknown): value is string | null =>
    value === null || (typeof value === 'string' && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value))
  try {
    const state = JSON.parse(text)
    if (
      Number.isSafeInteger(state?.count) &&
      state.count > 0 &&
      timestamp(state.through) &&
      timestamp(state.reference)
    ) {
      return { count: state.count, through: state.through, reference: state.reference }
    }
  } catch {
    // A corrupt preference does not block a chart.
  }
}
