import { seconds, stamp } from '@stock/charts'
import type { LoadTick, Quote } from '@stock/contracts'

export function subset(quotes: Quote[], watch: ReadonlySet<string>, onlyWatch: boolean, query: string) {
  const term = query.trim().toLowerCase()
  if (!term && !onlyWatch) return quotes
  return quotes.filter(
    q =>
      (!onlyWatch || watch.has(q.symbol)) &&
      (!term || q.name.toLowerCase().includes(term) || q.symbol.toLowerCase().includes(term)),
  )
}

export function toggle(watch: ReadonlySet<string>, symbol: string) {
  const next = new Set(watch)
  if (!next.delete(symbol)) next.add(symbol)
  return next
}

export function frameSummary(samples: number[]) {
  if (!samples.length) return null
  const sorted = samples.slice().sort((a, b) => a - b)
  return {
    n: sorted.length,
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1]!,
    over50: sorted.filter(x => x > 50).length,
  }
}

export function belongsToLoad(report: Record<string, unknown>, quotes: number, history: number) {
  const rows = report.load
  return (
    !!rows &&
    typeof rows === 'object' &&
    'quote_count' in rows &&
    'history_count' in rows &&
    rows.quote_count === quotes &&
    rows.history_count === history
  )
}

export interface Tape {
  quotes: Quote[]
  sequence: number
}
const epoch = seconds('14:32:08')

export function advance(previous: Tape, tick: LoadTick): Tape {
  const seq = previous.sequence + 1
  const time = stamp(epoch + previous.sequence)
  if (
    tick.dataset !== 'p0-load/v1' ||
    tick.sequence !== seq ||
    seq > 600 ||
    tick.at !== stamp(epoch + seq) ||
    !Array.isArray(tick.pricesFen) ||
    tick.pricesFen.length !== 5000 ||
    previous.quotes.length !== 5000
  ) {
    throw new Error('合成报价版本、时点或数量不一致')
  }
  const quotes = previous.quotes.map((q, i) => {
    const fen = tick.pricesFen[i]
    if (
      q.symbol !== 'TEST' + String(i + 1).padStart(4, '0') ||
      q.time !== time ||
      !Number.isSafeInteger(fen) ||
      Math.abs(Math.round(q.price * 100) - fen) !== 1
    ) {
      throw new Error('合成报价排列或价格不一致')
    }
    const price = fen / 100
    return { ...q, price, time: tick.at, spark: [...q.spark.slice(-17), price] }
  })
  return { sequence: seq, quotes }
}
