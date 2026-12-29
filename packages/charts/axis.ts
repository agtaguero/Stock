import type { Bar, Detail, Period } from '@stock/contracts'

// Synthetic load checks share the chart renderer without inventing order book,
// account or price-limit data that is absent from the synthetic tape.
export type ChartData = Pick<Detail, 'quote' | 'bars' | 'events'> &
  Partial<Pick<Detail, 'limitUp' | 'limitDown'>>

export const OPEN = 9 * 3600 + 30 * 60
export const MORNING_END = OPEN + 2 * 3600
export const AFTERNOON = 13 * 3600
export const CLOSE = 15 * 3600
export const ARCHIVE = 17 * 3600 + 20 * 60

export function seconds(stamp: string) {
  const time = stamp.slice(-8)
  return Number(time.slice(0, 2)) * 3600 + Number(time.slice(3, 5)) * 60 + Number(time.slice(6))
}

export function stamp(second: number) {
  const value = Math.max(0, Math.min(86399, Math.round(second)))
  return [Math.floor(value / 3600), Math.floor(value / 60) % 60, value % 60]
    .map(n => String(n).padStart(2, '0'))
    .join(':')
}

// Keep the closed lunch interval navigable without treating it as ninety traded minutes.
export function timeline(end: number) {
  const morning = MORNING_END - OPEN
  const intermission = 4 * 60
  const session = morning + intermission + end - AFTERNOON
  return {
    ratio(second: number) {
      const t = Math.min(end, Math.max(OPEN, second))
      if (t <= MORNING_END) return (t - OPEN) / session
      if (t < AFTERNOON)
        return (morning + (intermission * (t - MORNING_END)) / (AFTERNOON - MORNING_END)) / session
      return (morning + intermission + t - AFTERNOON) / session
    },
    time(fraction: number) {
      const offset = Math.max(0, Math.min(1, fraction)) * session
      if (offset <= morning) return Math.round(OPEN + offset)
      if (offset < morning + intermission)
        return Math.round(MORNING_END + ((offset - morning) * (AFTERNOON - MORNING_END)) / intermission)
      return Math.round(AFTERNOON + offset - morning - intermission)
    },
  }
}

export const isIntraday = (period: Period) => period === '1d' || period === '5d'
export const change = (price: number, reference: number) => ((price - reference) * 100) / reference
export const percent = (value: number, digits = 2) =>
  (value > 0 ? '+' : '') + value.toFixed(digits) + '%'
export const price = (value: number) => value.toFixed(2)

// Never bridge a missing practice minute. Lunch and a new session are separate draw runs.
export function continuous(previous: Bar | undefined, current: Bar) {
  if (!previous || current.time.slice(0, 10) !== previous.time.slice(0, 10)) return false
  const distance = seconds(current.time) - seconds(previous.time)
  return distance > 0 && distance <= 60
}

export interface Plot {
  x: number
  width: number
  top: number
  baseline: number
  bottom: number
  volumeTop: number
  volumeBottom: number
  innerHeight: number
}

export function plot(width: number, height: number, rem: number, horizon?: number): Plot {
  const x = width < 520 ? 13 : 24
  const inset = Math.min(width / 4, 8.2 * rem)
  const innerHeight = Math.max(100, height - rem * 1.9)
  const baseline = Math.round(
    // The track strip can disappear on a stock switch. Keep the shared
    // desktop horizon across that height change, with room for volume below.
    Math.max(innerHeight * 0.32, Math.min(innerHeight * 0.57, horizon ?? innerHeight * 0.504)),
  )
  return {
    x,
    width: Math.max(50, width - inset - x),
    // Leave the clock, the moon and its halo above the highest quote.
    top: Math.round(Math.min(baseline - 1.5 * rem, Math.max(3.86 * rem, innerHeight * 0.044))),
    baseline,
    bottom: Math.round(innerHeight * 0.803),
    volumeTop: Math.round(innerHeight * 0.823),
    volumeBottom: innerHeight,
    innerHeight,
  }
}

export type Indicator = 'average' | 'ma5' | 'ma10' | 'ma20' | 'volume'
export const indicatorLabel: Record<Indicator, string> = {
  average: '分时均价',
  ma5: 'MA 5',
  ma10: 'MA 10',
  ma20: 'MA 20',
  volume: '成交量',
}

export function average(bars: Bar[], days: number, minutes: boolean) {
  const result = new Array<number | null>(bars.length).fill(null)
  if (!Number.isInteger(days) || days <= 0) return result
  let sum = 0
  let start = 0
  bars.forEach((bar, i) => {
    if (minutes && !continuous(bars[i - 1], bar)) {
      start = i
      sum = 0
    }
    sum += bar.close
    if (i - start >= days) sum -= bars[i - days]!.close
    if (i - start + 1 >= days) result[i] = sum / days
  })
  return result
}

// A small symmetrical scale is stable on ordinary switching. A larger move uses
// actual limits for that symbol when they cover the range. No global 10% cap.
export function scaleFor(series: ChartData[], period: Period) {
  let extent = 0
  const minutes = isIntraday(period)
  for (const detail of series) {
    const ref = reference(detail, period)
    if (ref <= 0) continue
    let needed = 0
    for (const row of detail.bars) {
      needed = Math.max(needed, Math.abs(change(row.high, ref)), Math.abs(change(row.low, ref)))
    }
    if (period === '1d' && needed > 3 && detail.limitUp != null && detail.limitDown != null) {
      const band = Math.max(change(detail.limitUp, ref), -change(detail.limitDown, ref))
      if (band > 0 && Number.isFinite(band) && needed <= band + 0.01) needed = band
    }
    extent = Math.max(extent, needed)
  }
  if (extent <= 3) return 3
  if (extent <= 6) return Math.ceil(extent)
  if (minutes && extent <= 10.06) return 10
  return Math.ceil((extent - 0.001) / 5) * 5
}

export function reference(detail: ChartData, period: Period) {
  return period === '1d' ? detail.quote.prevClose : (detail.bars[0]?.close ?? detail.quote.prevClose)
}

export function timeLabels(end: number, compact: boolean) {
  const times = [OPEN, OPEN + 3600, MORNING_END, AFTERNOON, AFTERNOON + 3600, CLOSE]
  if (end > CLOSE) times.push(CLOSE + 3600, CLOSE + 7200)
  if (!compact) return times.map(time => ({ time, label: stamp(time).slice(0, 5) }))
  const labels = [
    { time: OPEN, label: '09:30' },
    { time: MORNING_END + 2700, label: '11:30 / 13:00' },
    { time: CLOSE, label: '15:00' },
  ]
  if (end > CLOSE) labels.push({ time: ARCHIVE, label: '17:20' })
  return labels
}
