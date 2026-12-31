import {
  shanghaiStamp,
  type AdjustedHistory,
  type ReferenceHistory,
  type OnlineQuote,
} from '@stock/contracts'

type Prices = AdjustedHistory['bars'][number]
export const fields = { last: '收', open: '开', high: '高', low: '低' } as const
export type PriceField = keyof typeof fields
const keys = Object.keys(fields) as PriceField[]

export function priceText(value: number) {
  return value.toFixed(6).replace(/(\.\d{2}.*?)0+$/, '$1')
}

// Subtract at full precision. An unadjusted price is a whole number of fen,
// but its adjusted counterpart may have six decimal places.
export function gap(raw: number, adjusted: number) {
  const difference = BigInt(Math.round(adjusted * 1e6)) - BigInt(Math.round(raw * 100)) * 10000n
  const abs = difference < 0n ? -difference : difference
  const fraction = (abs % 1000000n)
    .toString()
    .padStart(6, '0')
    .replace(/(\d{2}.*?)0+$/, '$1')
  return (difference > 0n ? '+' : difference < 0n ? '−' : '') + String(abs / 1000000n) + '.' + fraction
}

export function compareDays(raw: OnlineQuote, history: AdjustedHistory) {
  if (history.basis !== 'forward-per-guide' || history.source !== 'ashareapi/kline') return null
  return align(raw, history)
}

export function compareReference(raw: OnlineQuote, history: ReferenceHistory) {
  if (history.basis !== 'unadjusted-per-request' || history.source !== 'tickflow-free/klines')
    return null
  return align(raw, history)
}

function align(raw: OnlineQuote, history: AdjustedHistory | ReferenceHistory) {
  // Exclude the request day, even if either response arrives across midnight.
  // Identical rows do not certify the provider's adjustment method.
  if (
    raw.symbol !== history.symbol ||
    raw.evidence.checkedAt > history.requestedAt ||
    raw.evidence.basis !== 'unadjusted-per-guide' ||
    raw.evidence.source !== 'ashareapi/quote' ||
    history.scope !== 'personal-display' ||
    raw.evidence.scope !== 'personal-display'
  )
    return null
  const cutoff = shanghaiStamp(raw.evidence.requestedAt).slice(0, 10)
  const days = new Map<string, { raw?: Prices; peer?: Prices }>()
  const skipped = new Set<string>()
  for (const [series, bars] of [
    ['raw', raw.bars],
    ['peer', history.bars],
  ] as const) {
    for (const bar of bars) {
      if (bar.date >= cutoff) {
        skipped.add(bar.date)
        continue
      }
      const pair = days.get(bar.date) ?? {}
      if (pair[series]) return null
      pair[series] = bar
      days.set(bar.date, pair)
    }
  }
  const rows = Array.from(days.keys())
    .sort()
    .reverse()
    .map(date => {
      const { raw, peer } = days.get(date)!
      const differences = raw && peer ? keys.filter(key => raw[key] !== peer[key]) : null
      return { date, raw, peer, differences }
    })
  const paired = rows.filter(r => r.differences !== null)
  const changed = paired.filter(r => r.differences?.length).length
  return {
    cutoff,
    rows,
    skipped: skipped.size,
    paired: paired.length,
    changed,
    equal: paired.length - changed,
    single: rows.length - paired.length,
  }
}
