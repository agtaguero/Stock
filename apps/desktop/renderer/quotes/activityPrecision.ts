import {
  aShareSymbol,
  shanghaiStamp,
  quoteSession,
  type OnlineQuote,
  type OnlineBar,
  type OriginDay,
  type SessionStock,
} from '@stock/contracts'
import { hundredths } from './quoteUnits'
import type { RawDays } from './dayReferenceReview'

type Units = number | 'invalid' | null
type Outcome = 'missing' | 'invalid' | 'zero' | 'same' | 'both' | 'cut' | 'round' | 'neither'
export type Gap = { first: Units; file: Units; delta: number | null; outcome: Outcome }

function measured(v: Units | undefined) {
  if (v == null) return null
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : 'invalid'
}

export function diagnose(a: Units, b: Units | undefined): Gap {
  const first = measured(a),
    file = measured(b)
  if (first === 'invalid' || file === 'invalid') return { first, file, delta: null, outcome: 'invalid' }
  if (first === null || file === null) return { first, file, delta: null, outcome: 'missing' }
  if (first === 0 || file === 0) return { first, file, delta: null, outcome: 'zero' }
  const delta = file - first
  if (delta === 0) return { first, file, delta, outcome: 'same' }
  // A trial produces only an integral lot/yuan. Avoid adding 50 to a
  // near-maximum quantity; check the remainder without a floating division.
  const remainder = file % 100
  const cut = delta === remainder
  const nearest = delta === (remainder >= 50 ? remainder - 100 : remainder)
  return {
    first,
    file,
    delta,
    outcome: cut ? (nearest ? 'both' : 'cut') : nearest ? 'round' : 'neither',
  }
}

type Bounds = 'inside' | 'outside' | 'unknown'
// Price in 10^-4 yuan, amount in fen. Never round the average price.
function bounds(shares: Units, fen: Units, low: number | null, high: number | null): Bounds {
  if (
    typeof shares !== 'number' ||
    typeof fen !== 'number' ||
    !shares ||
    !fen ||
    !low ||
    !high ||
    !Number.isSafeInteger(low) ||
    !Number.isSafeInteger(high) ||
    low < 0 ||
    high < low
  )
    return 'unknown'
  const value = BigInt(fen) * 100n
  return value >= BigInt(shares) * BigInt(low) && value <= BigInt(shares) * BigInt(high)
    ? 'inside'
    : 'outside'
}
function asPrice(n: number) {
  const x = hundredths(n)
  return typeof x === 'number' ? x * 100 : null
}
function paired(q: OnlineBar, d: OriginDay) {
  const volume = diagnose(hundredths(q.lots), d.shares)
  const amount = diagnose(hundredths(q.amount), d.amountFen)
  return {
    date: d.date,
    prices:
      asPrice(q.open) === d.open &&
      asPrice(q.high) === d.high &&
      asPrice(q.low) === d.low &&
      asPrice(q.last) === d.close,
    volume,
    amount,
    primary: bounds(volume.first, amount.first, asPrice(q.low), asPrice(q.high)),
    secondary: bounds(volume.file, amount.file, d.low, d.high),
  }
}
export type Pair = ReturnType<typeof paired>

function history(q: OnlineQuote, symbol: string) {
  const e = q.evidence
  if (
    q.symbol !== symbol ||
    aShareSymbol(symbol) !== symbol ||
    e.source !== 'ashareapi/quote' ||
    e.scope !== 'personal-display' ||
    e.basis !== 'unadjusted-per-guide' ||
    ![e.requestedAt, q.receivedAt, e.checkedAt].every(
      x => Number.isSafeInteger(x) && x > 0 && x < Date.UTC(10000, 0, 1) - 28800000,
    ) ||
    q.receivedAt < e.requestedAt ||
    e.checkedAt < q.receivedAt
  )
    return null
  const cutoff = shanghaiStamp(e.requestedAt).slice(0, 10)
  const bars = new Map<string, OnlineBar>()
  let last = ''
  for (const bar of q.bars) {
    if (last && last <= bar.date) return null
    last = bar.date
    if (bar.date < cutoff && quoteSession(bar.date) === true) bars.set(bar.date, bar)
  }
  return bars
}

// Source identity, dates and row counts have already been checked by
// reviewReferences. Compare on the earlier of the two request dates.
export function historyPairs(quote: OnlineQuote, raw: RawDays) {
  const bars = history(quote, raw.symbol)
  if (
    !bars ||
    raw.source !== 'moneytree' ||
    raw.file !== 'origin' ||
    raw.requestedAt < quote.evidence.checkedAt ||
    !Number.isSafeInteger(raw.requestedAt) ||
    raw.days.some((d, i) => i > 0 && d.date >= raw.days[i - 1].date)
  )
    return []
  const pairs: Pair[] = []
  for (const day of raw.days) {
    const bar = bars.get(day.date)
    if (bar) pairs.push(paired(bar, day))
  }
  return pairs
}

export function tablePair(entry: SessionStock, date: string, quote?: OnlineQuote) {
  const bar = quote && history(quote, entry.symbol)?.get(date)
  if (!bar) return null
  return paired(bar, {
    date,
    open: entry.openFen * 100,
    high: entry.highFen * 100,
    low: entry.lowFen * 100,
    close: entry.closeFen * 100,
    prior: null,
    shares: entry.shares,
    amountFen: entry.amountFen,
  })
}

export function precisionCounts(rows: Pair[], key: 'volume' | 'amount') {
  const c = {
    same: 0,
    both: 0,
    cut: 0,
    round: 0,
    neither: 0,
    missing: 0,
    invalid: 0,
    zero: 0,
    higher: 0,
    lower: 0,
    large: 0,
    comparable: 0,
  }
  for (const {
    [key]: { outcome, delta },
  } of rows) {
    c[outcome]++
    if (delta === null) continue
    c.comparable++
    if (delta > 0) c.higher++
    if (delta < 0) c.lower++
    if (Math.abs(delta) >= 100) c.large++
  }
  return c
}

export function rangeCounts(rows: Pair[], key: 'primary' | 'secondary') {
  const c = { inside: 0, outside: 0, unknown: 0 }
  for (const r of rows) c[r[key]]++
  return c
}

// Exact display also for amounts close to Number.MAX_SAFE_INTEGER.
export function formatUnits(n: Units, places = 0, minimum = 0): string {
  if (n === null) return '缺项'
  if (n === 'invalid') return '精度待核'
  const digits = String(Math.abs(n)).padStart(places + 1, '0')
  const part = places ? digits.slice(-places).replace(/0+$/, '').padEnd(minimum, '0') : ''
  return (
    (n < 0 ? '−' : '') +
    digits.slice(0, digits.length - places).replace(/\B(?=(\d{3})+(?!\d))/g, ',') +
    (part ? '.' + part : '')
  )
}
