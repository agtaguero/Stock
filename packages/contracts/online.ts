// Separate from the demo tape: a trading date is not an exchange timestamp.
// The quote endpoint reports lots (手), unlike the offline Bar contract.
export interface OnlineBar {
  date: string
  open: number
  high: number
  low: number
  last: number
  lots: number | null
  amount: number | null
  turnover: number | null
}

export interface OnlineQuote {
  symbol: string
  receivedAt: number
  stale: boolean
  cacheSeconds: number | null
  degraded: boolean
  bars: OnlineBar[] // newest first
}

export type QuoteIssue =
  | 'symbol'
  | 'busy'
  | 'limit'
  | 'network'
  | 'timeout'
  | 'cancelled'
  | 'upstream'
  | 'unavailable'
  | 'format'
  | 'empty'

export type QuoteReply = { retryAt?: number } & (
  { ok: true; quote: OnlineQuote } | { ok: false; issue: QuoteIssue }
)

// Keep the exchange explicit on the wire. In particular 000001.SH is an index.
export function aShareSymbol(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 20) return null
  const match = /^(?:(SH|SZ))?(\d{6})(?:\.(SH|SZ))?$/.exec(input.trim().toUpperCase())
  if (!match || (match[1] && match[3])) return null
  const code = match[2]
  const market = /^(600|601|603|605|688)/.test(code)
    ? 'SH'
    : /^(000|001|002|003|300|301)/.test(code)
      ? 'SZ'
      : null
  const specified = match[1] || match[3]
  return market && (!specified || specified === market) ? code + '.' + market : null
}

export function shanghaiStamp(ms: number) {
  return new Date(ms + 8 * 3600_000).toISOString().slice(0, 19).replace('T', ' ')
}
