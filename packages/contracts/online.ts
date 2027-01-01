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
  groupSize?: number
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

const quoteIssues = [
  'symbol',
  'clock',
  'busy',
  'limit',
  'network',
  'timeout',
  'cancelled',
  'upstream',
  'unavailable',
  'format',
  'empty',
] as const
export type QuoteIssue = (typeof quoteIssues)[number]

// Enum values only. Never include the request URL, error, proxy, body or headers.
const quoteConnections = [
  'offline',
  'dns',
  'proxy',
  'certificate',
  'disconnected',
  'unreachable',
  'before-response',
  'reading',
  'start-timeout',
  'read-timeout',
  'denied',
  'service',
] as const
export type QuoteConnection = (typeof quoteConnections)[number]

// Used by the home alert and the explicitly invoked installation checks.
// Never forward free text from an exception, response, DOM or a test failure.
export function homeFailureCategory(value: unknown) {
  // Keep the desktop-only list out of the independently compiled offline pages.
  const categories: readonly string[] = [...quoteIssues, ...quoteConnections, 'page-check']
  return typeof value === 'string' && categories.includes(value) ? value : 'unclassified'
}

export type QuoteFailure = {
  ok: false
  issue: QuoteIssue
  retryAt?: number
  connection?: { source: 'ashareapi' | 'tickflow' | 'moneytree' | 'wmshare'; reason: QuoteConnection }
}
export type QuoteReply = { ok: true; quote: OnlineQuote; retryAt?: number } | QuoteFailure

// A server may omit a symbol. Keep the exact request order, with explicit
// gaps. Never infer a symbol from a block's position, or patch it from cache.
export interface QuoteGroup {
  requestedAt: number
  receivedAt: number
  checkedAt: number
  rows: { symbol: string; quote: OnlineQuote | null }[]
}
export type GroupReply = { ok: true; group: QuoteGroup; retryAt?: number } | QuoteFailure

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

// Optional manual comparison. Daily bucket times must never become quote times.
export interface ReferenceHistory extends Omit<AdjustedHistory, 'source' | 'basis'> {
  source: 'tickflow-free/klines'
  basis: 'unadjusted-per-request'
  // Numeric observations only. The source has not established the units.
  activity?: { date: string; volume: number | null; amount: number | null }[]
}

// Canonical decimal value after JSON decoding. Bound precision before scaling,
// including for small values that JS writes using scientific notation.
export function activityUnits(n: unknown): bigint | null {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > Number.MAX_SAFE_INTEGER) return null
  const text = n > 0 && n < 0.000001 ? n.toFixed(8) : String(n)
  if (Number(text) !== n || !/^\d+(?:\.\d{1,8})?$/.test(text)) return null
  const [whole, part = ''] = text.split('.')
  if (part && (whole + part).replace(/^0+/, '').length > 15) return null
  return BigInt(whole + part.padEnd(8, '0'))
}

export type ReferenceReply = { ok: true; history: ReferenceHistory; retryAt?: number } | QuoteFailure

// Index codes have to include the market. In particular, 000001.SH is
// an index measured in points, while 000001.SZ is an equity priced in yuan.
export const indices = { '000001.SH': '上证指数', '399006.SZ': '创业板指' } as const
export type IndexCode = keyof typeof indices
export type Instrument = { kind: 'stock'; symbol: string } | { kind: 'index'; symbol: IndexCode }
export type DailyHistory = ReferenceHistory & Instrument
export type DailyReply = { ok: true; history: DailyHistory; retryAt?: number } | QuoteFailure

// Aggregate counts have neither an individual security nor a verified as-of date.
export interface MarketBreadth {
  source: 'ashareapi/changedist'
  scope: 'personal-display'
  requestedAt: number
  receivedAt: number
  checkedAt: number
  sessionDate: null
  eventAt: null
  stale: boolean
  degraded: boolean
  cacheSeconds: number | null
  up: number
  flat: number
  down: number
  suspended: number
  limitUp: number
  limitDown: number
}

export type BreadthReply = { ok: true; market: MarketBreadth; retryAt?: number } | QuoteFailure

// The provider's dated market summary is separate from undated changedist.
// Decimal strings preserve the precision of index points and turnover in 亿元.
export const closingIndices = ['上证指数', '深证成指', '创业板指'] as const
export type ClosingFigures =
  | {
      kind: 'trade'
      turnoverYi: string
      indices: { name: (typeof closingIndices)[number]; close: string; high: string; low: string }[]
    }
  | {
      kind: 'updown'
      total: number
      up: number
      flat: number
      down: number
      limitUp: number
      limitDown: number
    }
export type ClosingKind = ClosingFigures['kind']
export type ClosingMarket = ClosingFigures & {
  source: 'ashareapi/market-overview'
  scope: 'personal-display'
  sessionDate: string
  serviceDay: string | null
  eventAt: null
  requestedAt: number
  receivedAt: number
  checkedAt: number
  stale: boolean
  cacheSeconds: number | null
  degraded: boolean
}
export type ClosingReply = { ok: true; market: ClosingMarket; retryAt?: number } | QuoteFailure

export type Exchange = 'SH' | 'SZ'
export interface DirectoryEntry {
  symbol: string
  name: string
  listingDate: string | null
}

/** Point-in-time validity and trading status are not supplied by a name lookup. */
export interface StockDirectory {
  source: 'tickflow-free/instruments'
  scope: 'personal-display'
  market: Exchange
  requestedAt: number
  receivedAt: number
  checkedAt: number
  excluded: number
  entries: DirectoryEntry[]
}

export type DirectoryReply = { ok: true; directory: StockDirectory; retryAt?: number } | QuoteFailure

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

// Published exchange closures, inclusive MMDD. Same bounded subset as
// services/market/import_calendar.py. Never extrapolate future trading dates.
const closures: Record<string, string> = {
  '2025': '0101 0128-0204 0404-0406 0501-0505 0531-0602 1001-1008',
  '2026': '0101-0103 0215-0223 0404-0406 0501-0505 0619-0621 0925-0927 1001-1007',
  '2027': '0101-0103 0205-0213 0403-0405 0501-0505 0609 0915 1001-1007',
}

// Weekends also rule out a daily bar outside coverage. Positive calendar
// guidance in the UI always needs a published schedule for that year.
export function publishedQuoteYear(iso: string) {
  return Object.hasOwn(closures, iso.slice(0, 4))
}

export function quoteSession(iso: string) {
  const weekday = new Date(iso).getUTCDay()
  if (weekday === 0 || weekday === 6) return false
  const spans = closures[iso.slice(0, 4)]
  if (!spans) return null
  const mmdd = iso.slice(5, 7) + iso.slice(8)
  return !spans.split(' ').some(span => {
    const [start, end = start] = span.split('-')
    return start <= mmdd && mmdd <= end
  })
}
