import { activityUnits, type OnlineBar, type OnlineQuote, type ReferenceHistory } from '@stock/contracts'
import { compareReference } from './basis'

const scale = 100_000_000n

// Display exactly the same decoded values we compared, even below a cent.
export function activityGap(first: number | null, second: number | null) {
  const x = activityUnits(first)
  const y = activityUnits(second)
  if (x === null || y === null || !x || !y) return '—'
  if (x === y) return '0'
  const d = y > x ? y - x : x - y
  const tail = String(d % scale)
    .padStart(8, '0')
    .replace(/0+$/, '')
  return (y > x ? '+' : '−') + String(d / scale) + (tail ? '.' + tail : '')
}
type Difference = 'same' | 'small' | 'different' | 'missing' | 'zero'
type Bounds = 'inside' | 'outside' | 'zero' | 'missing'

export function amountBounds(bar: Pick<OnlineBar, 'lots' | 'amount' | 'low' | 'high'>): Bounds {
  const lots = activityUnits(bar.lots)
  const amount = activityUnits(bar.amount)
  const low = activityUnits(bar.low)
  const high = activityUnits(bar.high)
  if (lots === null || amount === null || !low || !high || low > high) return 'missing'
  if (!lots || !amount) return 'zero'
  return amount * scale >= 100n * lots * low && amount * scale <= 100n * lots * high
    ? 'inside'
    : 'outside'
}

function compare(a: number | null, b: number | null, multiplier: bigint): Difference {
  const first = activityUnits(a)
  const second = activityUnits(b)
  if (first === null || second === null) return 'missing'
  if (!first || !second) return 'zero'
  const delta = first * multiplier - second
  if (delta === 0n) return 'same'
  const abs = delta < 0n ? -delta : delta
  return abs < multiplier * scale ? 'small' : 'different'
}

type AmountBand = 'same' | 'ppm' | 'bp' | 'percent' | 'large' | 'zero' | 'missing'
export function amountBand(first: number | null, other: number | null): AmountBand {
  const x = activityUnits(first)
  const y = activityUnits(other)
  if (x === null || y === null) return 'missing'
  if (!x || !y) return 'zero'
  const d = x >= y ? x - y : y - x
  if (d === 0n) return 'same'
  if (d * 1_000_000n < x) return 'ppm'
  if (d * 10_000n < x) return 'bp'
  if (d * 100n < x) return 'percent'
  return 'large'
}

export function dayActivity(quote: OnlineQuote, history: ReferenceHistory) {
  const aligned = compareReference(quote, history)
  if (!aligned) return null
  // Reject an entire mismatched column layout rather than pairing by array index.
  const values = history.activity
  const verified =
    values?.length === history.bars.length && values.every((x, i) => x?.date === history.bars[i].date)
  const peer = new Map(verified ? values.map(x => [x.date, x] as const) : [])
  const raw = new Map(quote.bars.map(b => [b.date, b]))
  const rows = aligned.rows
    .filter(r => r.differences !== null)
    .map(({ date, differences, peer: price }) => {
      const a = raw.get(date)!
      const b = peer.get(date)
      const volume = b?.volume ?? null
      const amount = b?.amount ?? null
      return {
        date,
        pricesMatch: differences?.length === 0,
        direct: compare(a.lots, volume, 1n),
        scaled: compare(a.lots, volume, 100n),
        cash: compare(a.amount, amount, 1n),
        band: amountBand(a.amount, amount),
        assumed: amountBounds({ lots: volume, amount, low: price!.low, high: price!.high }),
        bounds: amountBounds(a),
        lots: a.lots,
        yuan: a.amount,
        volume,
        amount,
      }
    })
  function tally(field: 'direct' | 'scaled' | 'cash') {
    const counts = { same: 0, small: 0, different: 0, missing: 0, zero: 0 }
    for (const row of rows) counts[row[field]]++
    return counts
  }
  const bounds = { inside: 0, outside: 0, zero: 0, missing: 0 }
  const assumed = { ...bounds }
  const bands = { same: 0, ppm: 0, bp: 0, percent: 0, large: 0, missing: 0, zero: 0 }
  for (const row of rows) {
    bounds[row.bounds]++
    assumed[row.assumed]++
    bands[row.band]++
  }
  const summary = {
    paired: aligned.paired,
    single: aligned.single,
    skipped: aligned.skipped,
    priceMatches: aligned.equal,
    layout: verified,
    direct: tally('direct'),
    scaled: tally('scaled'),
    cash: tally('cash'),
    bounds,
    bands,
    assumed,
    fullPairs: rows.filter(
      r => !['missing', 'zero'].includes(r.cash) && !['missing', 'zero'].includes(r.direct),
    ).length,
  }
  return { rows, summary }
}
