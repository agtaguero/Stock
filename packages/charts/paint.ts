import type { Bar, Period } from '@stock/contracts'
import {
  AFTERNOON,
  CLOSE,
  MORNING_END,
  average,
  change,
  continuous,
  isIntraday,
  percent,
  plot,
  reference,
  seconds,
  timeLabels,
  timeline,
} from './axis'
import type { ChartData, Indicator, Plot } from './axis'
import { priceAxis } from './prices'

type Context = CanvasRenderingContext2D
export interface Surface {
  width: number
  height: number
  rem: number
  dpr: number
  baseline?: number
}
export interface ChartSpec {
  series: ChartData[]
  period: Period
  at: string
  end: number
  indicators: Indicator[]
  highlight: string
  extent: number
  span: number
  offset: number
  basis?: Bar
  moving?: Record<number, (number | null)[]>
}
export interface Coordinates {
  box: Plot
  start: number
  ticks: { text: string; y: number }[]
  marks: { text: string; x: number; align: CanvasTextAlign }[]
  xTime: (time: number) => number
  timeAt: (x: number) => number
  xBar: (bar: Bar, index: number) => number
  yPct: (pct: number) => number
  yPrice: (p: number, ref: number) => number
}

export function coordinates(spec: ChartSpec, size: Surface): Coordinates {
  const { end, period, extent, offset, span } = spec
  const { width, height, rem } = size
  const box = plot(width, height, rem, size.baseline)
  const compare = spec.series.length > 1
  if (compare) {
    // The comparison has no volume panel. Allow enough space after the
    // 15:00 mark for the line end, its name and signed return, even at 130%.
    box.width = Math.max(50, width - box.x - rem * 10.85)
    box.volumeTop = box.innerHeight
    box.bottom = box.innerHeight - rem * 0.8
    const arm = (box.bottom - box.top) * 0.39
    box.baseline = Math.round(
      Math.max(box.top + arm, Math.min(box.bottom - arm, size.baseline ?? (box.bottom + box.top) / 2)),
    )
  }
  const clock = timeline(end)
  const session = timeline(CLOSE)
  const data = spec.series[0]?.bars ?? []
  const candles = !isIntraday(period)
  const days = period === '5d' ? [...new Set(data.map(d => d.time.slice(0, 10)))] : []
  const slots = Math.max(1, data.length)
  const start = Math.max(0, 1 - offset - span)
  const xRatio = (ratio: number) => box.x + ((ratio - start) / span) * box.width
  const xTime = (time: number) => xRatio(clock.ratio(time))
  const timeAt = (x: number) => clock.time(start + ((x - box.x) * span) / box.width)
  const xBar = (bar: Bar, i: number) => {
    if (candles) return xRatio((i + 0.5) / slots)
    const t = seconds(bar.time)
    if (period === '1d') return xTime(Math.min(seconds(spec.at), t + (t >= CLOSE - 180 ? 180 : 60)))
    const day = days.indexOf(bar.time.slice(0, 10))
    return xRatio((day + session.ratio(t + (t >= CLOSE - 180 ? 180 : 60))) / Math.max(days.length, 1))
  }
  const marks: Coordinates['marks'] = []
  const add = (x: number, text: string, align: CanvasTextAlign = 'center') => {
    if (x < box.x - 0.1 || x > box.x + box.width + 0.1) return
    marks.push({ x, text, align })
  }
  if (period === '1d') {
    for (const { time, label } of timeLabels(end, box.width < rem * 37)) {
      if (end > CLOSE && Math.abs(xTime(time) - xTime(seconds(spec.at))) < rem * 1.5) continue
      add(
        xTime(time),
        label,
        time === MORNING_END ? 'right' : time === AFTERNOON || marks.length === 0 ? 'left' : 'center',
      )
    }
  } else if (period === '5d') {
    days.forEach((day, i) => add(xRatio((i + 0.5) / days.length), day.slice(5)))
  } else {
    if (data.length) {
      const n = Math.min(data.length, Math.max(2, Math.floor(box.width / (rem * 6.2))))
      const crossYear = data[0]!.time.slice(0, 4) !== data.at(-1)!.time.slice(0, 4)
      for (let j = 0; j < n; j++) {
        const i = Math.round(((data.length - 1) * j) / Math.max(n - 1, 1))
        const bar = data[i]!
        const label =
          period === 'month' || (crossYear && data.length > 200)
            ? bar.time.slice(0, 7)
            : bar.time.slice(5, 10)
        add(xBar(bar, i), label, !j ? 'left' : j === n - 1 ? 'right' : 'center')
      }
      return {
        box,
        start,
        marks,
        xTime,
        timeAt,
        xBar,
        ...priceAxis(data, box, rem, spec.basis ?? data[0]!, spec.moving),
      }
    }
  }
  const negative = spec.series.reduce((min, series) => {
    const ref = reference(series, period)
    if (ref <= 0) return min
    return series.bars.reduce((lowest, row) => Math.min(lowest, change(row.low, ref)), min)
  }, 0)
  // Keep the lowest price entirely above the volume panel even after a limit-down move.
  const amplitude = Math.min(
    box.baseline - box.top,
    ((box.bottom - box.baseline) * extent) / Math.max(0.01, -negative),
  )
  const yPct = (pct: number) => box.baseline - (pct / extent) * amplitude
  const yPrice = (p: number, ref: number) => yPct(change(p, ref))
  const step =
    spec.extent <= 4
      ? 1
      : spec.extent <= 6
        ? 2
        : spec.extent <= 10
          ? 2.5
          : 5 * Math.ceil(spec.extent / 20)
  const ticks = [-4, -3, -2, -1, 1, 2, 3, 4].flatMap(n => {
    const pct = step * n
    const y = yPct(pct)
    if (
      Math.abs(pct) >= spec.extent ||
      y > box.volumeTop - 0.6 * rem ||
      y < box.top ||
      Math.abs(box.baseline - y) < rem * 1.8
    )
      return []
    return [{ text: percent(pct, Number.isInteger(pct) ? 0 : 1), y }]
  })
  return { box, start, marks, ticks, xTime, timeAt, xBar, yPct, yPrice }
}

export function prepare(canvas: HTMLCanvasElement, size: Surface) {
  const { width, height, dpr } = size
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const w = Math.round(width * dpr),
    h = Math.round(height * dpr)
  if (canvas.width !== w) canvas.width = w
  if (canvas.height !== h) canvas.height = h
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, height)
  return ctx
}

export function palette(container: Element) {
  const style = getComputedStyle(container)
  const value = (name: string) => style.getPropertyValue('--' + name).trim()
  return {
    up: value('up'),
    down: value('down'),
    dim: value('secondary'),
    text: value('text'),
    line: value('axis'),
    average: value('vwap'),
    paper: value('paper'),
    sea: value('sea'),
    focus: value('focus'),
    dark: style.colorScheme === 'dark',
  }
}
type Palette = ReturnType<typeof palette>

function rule(c: Context, y: number, x1: number, x2: number, color: string, dpr: number) {
  c.fillStyle = color
  c.fillRect(x1, Math.round(y * dpr) / dpr, x2 - x1, 1 / dpr)
}

export function paintGrid(
  canvas: HTMLCanvasElement,
  size: Surface,
  geometry: Coordinates,
  color: Palette,
) {
  const c = prepare(canvas, size)
  const { width, rem, dpr } = size
  const { box, marks, ticks } = geometry
  if (!c) return
  c.textBaseline = 'middle'
  for (const { y } of ticks) {
    rule(c, y, box.x, width - box.x - rem * 3.4, color.line, dpr)
  }
  c.fillStyle = color.dim
  c.font = `400 ${0.846 * rem}px Inter, "Noto Sans CJK SC", sans-serif`
  for (const { x, text, align } of marks) {
    c.textAlign = align
    c.fillText(text, x, box.volumeBottom + 1.1 * rem)
  }
}

function pricePath(
  data: Bar[],
  projectX: Coordinates['xBar'],
  projectY: (p: number) => number,
  values?: (number | null)[],
) {
  const complete = new Path2D()
  const partial = new Path2D()
  let last: { x: number; y: number } | null = null
  data.forEach((bar, i) => {
    const p = values ? values[i] : bar.close
    if (p == null) {
      last = null
      return
    }
    const x = projectX(bar, i)
    const y = projectY(p)
    if (last && continuous(data[i - 1], bar)) {
      if (bar.complete) complete.lineTo(x, y)
      else {
        partial.moveTo(last.x, last.y)
        partial.lineTo(x, y)
        complete.moveTo(x, y)
      }
    } else {
      complete.moveTo(x, y)
    }
    last = { x, y }
  })
  return { complete, partial }
}

function paintLine(
  c: Context,
  item: ChartData,
  geometry: Coordinates,
  color: Palette,
  period: Period,
  variant: number,
  compare: boolean,
) {
  const { xBar, box, yPrice } = geometry
  const ref = reference(item, period)
  if (ref <= 0) return
  const bars = item.bars
  const y = (v: number) => yPrice(v, ref)
  const { complete, partial } = pricePath(bars, xBar, y)
  const filled = new Path2D()
  // Close each uninterrupted run independently at the reference line.
  if (!compare)
    bars.forEach((bar, i) => {
      const x = xBar(bar, i)
      if (!continuous(bars[i - 1], bar)) filled.moveTo(x, box.baseline)
      filled.lineTo(x, y(bar.close))
      const next = bars[i + 1]
      if (!next || !continuous(bar, next)) {
        filled.lineTo(x, box.baseline)
        filled.closePath()
      }
    })
  const dashes = [[], [5, 3], [1, 3], [7, 3, 1, 3]]
  c.lineCap = 'round'
  c.lineJoin = 'round'
  for (const above of [true, false]) {
    c.save()
    c.beginPath()
    c.rect(0, above ? 0 : box.baseline, box.x + box.width + 2, above ? box.baseline : box.innerHeight)
    c.clip()
    const tone = above ? color.up : color.down
    if (!compare) {
      const gradient = c.createLinearGradient(0, box.baseline, 0, above ? box.top : box.baseline * 1.8)
      gradient.addColorStop(0, tone + (color.dark ? '0a' : '05'))
      gradient.addColorStop(1, tone + (color.dark ? '40' : '43'))
      c.fillStyle = gradient
      c.fill(filled)
    }
    c.lineWidth = variant ? 1.6 : 1.8
    c.strokeStyle = tone
    c.setLineDash(dashes[variant % dashes.length]!)
    c.stroke(complete)
    c.setLineDash([1.3, 3.2])
    c.stroke(partial)
    c.restore()
  }
}

function paintCandles(
  c: Context,
  item: ChartData,
  geometry: Coordinates,
  color: Palette,
  spec: ChartSpec,
) {
  const ref = reference(item, spec.period)
  const { box, xBar, yPrice } = geometry
  const size = box.width / Math.max(1, item.bars.length * spec.span)
  const w = Math.min(24, Math.max(1, size * 0.67))
  for (let i = 0; i < item.bars.length; i++) {
    const d = item.bars[i]!
    const x = xBar(d, i)
    if (x + w < box.x || x - w > box.x + box.width) continue
    const y = Math.min(yPrice(d.open, ref), yPrice(d.close, ref))
    const h = Math.max(1, Math.abs(yPrice(d.open, ref) - yPrice(d.close, ref)))
    c.fillStyle = c.strokeStyle = d.close >= d.open ? color.up : color.down
    const high = yPrice(d.high, ref)
    c.fillRect(x - 0.5, high, 1, Math.max(1, yPrice(d.low, ref) - high))
    if (d.close >= d.open && w >= 2) {
      c.fillStyle = y < box.baseline ? color.paper : color.sea
      c.fillRect(x - w / 2, y, w, h)
      c.setLineDash(d.complete ? [] : [2, 2])
      c.strokeRect(x - w / 2, y, w, h)
      c.setLineDash([])
    } else c.fillRect(x - w / 2, y, w, h)
  }
}

export const movingColors = ['#B37A2F', '#8271CA', '#267AA9']
function paintIndicators(
  c: Context,
  item: ChartData,
  geometry: Coordinates,
  spec: ChartSpec,
  color: Palette,
) {
  const bars = item.bars
  const ref = reference(item, spec.period)
  const { box, xBar, yPrice } = geometry
  const minutes = isIntraday(spec.period)
  const indicators = spec.indicators
  if (indicators.includes('volume') && bars.length) {
    const max = bars.reduce((best, row) => Math.max(best, row.volume), 1)
    const count = minutes ? (spec.period === '5d' ? 1200 : spec.end > CLOSE ? 384 : 244) : bars.length
    const w = Math.min(16, Math.max(0.6, (box.width * 0.67) / count / spec.span))
    c.save()
    c.globalAlpha = 0.56
    bars.forEach((bar, i) => {
      const h = ((box.volumeBottom - box.volumeTop) * bar.volume) / max
      const x = xBar(bar, i)
      const basis = minutes ? (bars[i - 1]?.close ?? bar.open) : bar.open
      c.fillStyle = bar.close >= basis ? color.up : color.down
      if (h > 0) c.fillRect(x - w / 2, box.volumeBottom - h, w, h)
    })
    c.restore()
  }
  if (minutes && indicators.includes('average')) {
    const { complete, partial } = pricePath(
      bars,
      xBar,
      v => yPrice(v, ref),
      bars.map(d => d.average),
    )
    c.strokeStyle = color.average
    c.lineWidth = 1.15
    c.stroke(complete)
    c.setLineDash([2, 2])
    c.stroke(partial)
    c.setLineDash([])
  }
  const periods = [5, 10, 20] as const
  periods.forEach((n, index) => {
    if (!indicators.includes(('ma' + n) as Indicator)) return
    const values = spec.moving?.[n] ?? average(bars, n, minutes)
    const line = new Path2D()
    let started = false
    bars.forEach((d, i) => {
      const v = values[i]
      if (v == null) {
        started = false
        return
      }
      const x = xBar(d, i),
        y = yPrice(v, ref)
      if (started) line.lineTo(x, y)
      else line.moveTo(x, y)
      started = true
    })
    c.strokeStyle = movingColors[index]!
    c.lineWidth = 1.25
    c.stroke(line)
  })
}

export function paintSeries(
  canvas: HTMLCanvasElement,
  spec: ChartSpec,
  size: Surface,
  geometry: Coordinates,
  color: Palette,
) {
  const c = prepare(canvas, size)
  const { box } = geometry
  if (!c || !spec.series.length) return
  const compare = spec.series.length > 1
  c.save()
  c.beginPath()
  c.rect(box.x - 1, 0, box.width + 2, box.innerHeight)
  c.clip()
  spec.series.forEach((item, i) => {
    c.save()
    if (spec.highlight && spec.highlight !== item.quote.symbol) c.globalAlpha = 0.3
    if (isIntraday(spec.period)) paintLine(c, item, geometry, color, spec.period, i, compare)
    else paintCandles(c, item, geometry, color, spec)
    if (!compare) paintIndicators(c, item, geometry, spec, color)
    c.restore()
  })
  c.restore()
}
