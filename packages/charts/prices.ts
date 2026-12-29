import { price } from './axis'
import type { Bar } from '@stock/contracts'
import type { Plot } from './axis'

// Scale K lines in yuan over the visible candles and visible moving averages.
// No percentages of an off-screen, possibly years-old reference are shown.
export function priceAxis(
  bars: Bar[],
  box: Plot,
  rem: number,
  basis: Bar,
  moving?: Record<number, (number | null)[]>,
) {
  let low = Infinity,
    high = -Infinity
  for (const bar of bars) {
    low = Math.min(low, bar.low)
    high = Math.max(high, bar.high)
  }
  if (moving) {
    for (const line of Object.values(moving)) {
      for (const v of line)
        if (v != null) {
          low = Math.min(low, v)
          high = Math.max(high, v)
        }
    }
  }
  const margin = Math.max(0.02, (high - low) * 0.07)
  const min = Math.max(0, low - margin),
    max = high + margin
  const h = box.bottom - box.top
  const yPrice = (value: number) => box.top + ((max - value) / (max - min)) * h
  const ref = basis.complete ? basis.close : basis.open
  box.baseline = yPrice(ref)
  const count = Math.min(7, Math.max(2, Math.floor(h / (4.1 * rem))))
  const unit = Math.max(0.01, (max - min) / count)
  const order = 10 ** Math.floor(Math.log10(unit))
  const step = (unit / order <= 1 ? 1 : unit / order <= 2 ? 2 : unit / order <= 5 ? 5 : 10) * order
  const ticks = []
  const start = Math.ceil(min / step)
  for (let i = 0; i <= count && start + i <= Math.floor(max / step); i++) {
    const val = (start + i) * step
    const y = yPrice(val)
    if (Math.abs(y - box.baseline) >= 1.7 * rem) ticks.push({ y, text: price(val) })
  }
  return { yPrice, ticks, yPct: (pct: number) => yPrice(ref * (1 + pct / 100)) }
}
