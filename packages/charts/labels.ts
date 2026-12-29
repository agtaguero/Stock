import { change, percent, price, reference } from './axis'
import type { ChartSpec, Coordinates, Surface } from './paint'

// Anchors belong to the data. Only the adjoining text can move. Reserve
// widths in em so a font-size change needs no synchronous DOM measurement.
export function labelsFor(spec: ChartSpec, size: Surface, plot: Coordinates) {
  const { box, xBar, yPrice } = plot
  const { rem, width } = size
  const { period, series } = spec
  const compare = series.length > 1
  const first = series[0]!
  const gap = 1.28 * rem
  const bottom = box.volumeTop - 0.62 * rem
  const occupied: { left: number; right: number; y: number }[] = []
  const free = (left: number, right: number, y: number) =>
    occupied.every(tag => right < tag.left || left > tag.right || Math.abs(y - tag.y) >= 1.16 * rem)

  const ends = series
    .map((item, i) => {
      const last = item.bars.at(-1)
      if (!last) return null
      const x = xBar(last, item.bars.length - 1)
      if (x < box.x || x > box.x + box.width + 1) return null
      const ref = reference(item, period)
      const value = period === '1d' ? item.quote.price : last.close
      const y = yPrice(value, ref)
      const pct = change(value, ref)
      const text = compare ? percent(pct) : price(value)
      return { x, y, pct, text, symbol: item.quote.symbol, i, top: y }
    })
    .filter(tag => tag != null)
    .sort((a, b) => a.y - b.y)

  let floor = box.top
  for (const [i, tag] of ends.entries()) {
    const max = bottom - gap * (ends.length - i - 1)
    // Keep the baseline from striking through a value at (or near) 0%.
    const close = Math.abs(tag.y - box.baseline) < 0.76 * rem
    const target = close ? box.baseline + (tag.pct < 0 ? 0.76 : -0.76) * rem : tag.y
    tag.top = Math.min(max, Math.max(floor, target))
    floor = tag.top + gap
    const left = tag.x + 12
    occupied.push({ left: left - 3, right: left + (tag.text.length * 0.68 + 0.25) * rem, y: tag.top })
  }

  const title = period === '1d' ? '昨收' : first.bars[0]?.time.slice(5, 10) || '参考'
  const text = title + ' ' + (compare ? '0%' : price(reference(first, period)))
  const right = width - 1.45 * rem
  const left = right - (period === '1d' ? 6.1 : 7.7) * rem
  const slots = [-1, 1, -2, 2, -3, 3, -4, 4, -5, 5].map(
    n => box.baseline + Math.sign(n) * (0.91 * rem + (Math.abs(n) - 1) * gap),
  )
  const y = slots.find(y => y >= box.top - rem && y <= bottom && free(left, right, y)) ?? slots[0]!
  occupied.push({ left, right, y })

  const last = first.bars.at(-1)
  let mean
  if (!compare && period === '1d' && spec.indicators.includes('average') && last && ends[0]) {
    const left = ends[0].x + 12
    const right = left + 6.1 * rem
    const y = yPrice(last.average, first.quote.prevClose)
    if (
      y >= box.top &&
      y <= bottom &&
      Math.abs(y - box.baseline) > 0.8 * rem &&
      right <= width &&
      free(left, right, y)
    ) {
      mean = { left, y, text: '均价 ' + price(last.average) }
      occupied.push({ left, right, y })
    }
  }
  // Percent ticks are secondary to the actual price and yesterday's close.
  const ticks = plot.ticks.filter(tick => free(width - box.x - 3.4 * rem, width - box.x, tick.y))
  return { ends, base: { text, y }, mean, ticks }
}
