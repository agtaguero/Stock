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

// /v1/quote has no event clock, official reference price, or individual
// trading status. New provider fields need their own reviewed contract.
export interface OnlineEvidence {
  source: 'ashareapi/quote'
  scope: 'personal-display'
  requestedAt: number
  checkedAt: number
  eventAt: null
  publishedAt: null
  referenceClose: null
  status: 'unknown'
  basis: 'unadjusted-per-guide'
  identity: 'market-and-code' | 'code-only' | 'request-only'
  previousSession: string | null // calendar date, not proof of a trade
  missingSessions: number | null // between first and last bar, null outside coverage
}

export interface OnlineQuote {
  symbol: string
  receivedAt: number
  evidence: OnlineEvidence
  stale: boolean
  cacheSeconds: number | null
  degraded: boolean
  bars: OnlineBar[] // newest first
}

export type QuoteIssue =
  | 'symbol'
  | 'clock'
  | 'busy'
  | 'limit'
  | 'network'
  | 'timeout'
  | 'cancelled'
  | 'upstream'
  | 'unavailable'
  | 'format'
  | 'empty'

export type QuoteFailure = { ok: false; issue: QuoteIssue; retryAt?: number }
export type QuoteReply = { ok: true; quote: OnlineQuote; retryAt?: number } | QuoteFailure

// A separate, non-executable price series. It cannot stand in for an unadjusted quote.
export interface AdjustedHistory {
  source: 'ashareapi/kline'
  basis: 'forward-per-guide'
  scope: 'personal-display'
  symbol: string
  requestedAt: number
  receivedAt: number
  checkedAt: number
  identity: OnlineEvidence['identity']
  stale: boolean
  cacheSeconds: number | null
  degraded: boolean
  bars: Pick<OnlineBar, 'date' | 'open' | 'high' | 'low' | 'last'>[]
}

export type AdjustedReply = { ok: true; history: AdjustedHistory; retryAt?: number } | QuoteFailure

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
