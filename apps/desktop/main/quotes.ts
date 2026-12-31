import {
  aShareSymbol,
  shanghaiStamp,
  type AdjustedReply,
  type OnlineBar,
  type OnlineEvidence,
  type QuoteFailure,
  type QuoteReply,
} from '@stock/contracts'

const MAX_BYTES = 128 * 1024
const MINUTE = 60_000
const TIMEOUT = 12_000
const DAY = 86_400_000
const CLOCK_LIMIT = Date.UTC(10000, 0, 1) - 8 * 3_600_000
type Transport = (url: string, init: RequestInit) => Promise<Response>
type Fields = Record<string, unknown>
type Endpoint = 'quote' | 'kline'
type Timing = { requestedAt: number; clock: () => number }

// Published exchange closures, inclusive MMDD. Same bounded subset as
// services/market/import_calendar.py. Never extrapolate future trading dates.
const closures: Record<string, string> = {
  '2025': '0101 0128-0204 0404-0406 0501-0505 0531-0602 1001-1008',
  '2026': '0101-0103 0215-0223 0404-0406 0501-0505 0619-0621 0925-0927 1001-1007',
  '2027': '0101-0103 0205-0213 0403-0405 0501-0505 0609 0915 1001-1007',
}

function session(iso: string) {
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

function calendar(bars: OnlineBar[]) {
  const first = bars[0].date
  const oldest = bars.at(-1)!.date
  let previousSession: string | null = null
  let missingSessions = 1 - bars.length
  if (session(first) === null) return { previousSession, missingSessions: null }
  // Work in UTC on date labels only. Stop at the first unknown weekday.
  for (let ms = Date.parse(first) - DAY; ; ms -= DAY) {
    const day = new Date(ms).toISOString().slice(0, 10)
    const open = session(day)
    if (open === null)
      return { previousSession, missingSessions: day >= oldest ? null : missingSessions }
    if (open) {
      previousSession ??= day
      if (day >= oldest) missingSessions++
    }
    if (previousSession && day <= oldest) return { previousSession, missingSessions }
  }
}

function object(value: unknown): value is Fields {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

// Do not coerce blanks, booleans, exponent strings, or missing figures to zero.
function decimal(value: unknown): number | null {
  if (typeof value === 'string' && /^\d{1,16}(?:\.\d{1,8})?$/.test(value)) value = Number(value)
  return typeof value === 'number' && value >= 0 && value <= Number.MAX_SAFE_INTEGER ? value : null
}

function price(value: unknown): number | null {
  // This endpoint is restricted to raw A-share prices. Never round a
  // sub-fen quote, or draw a chart whose extreme values lose fen precision.
  if (typeof value === 'string' && !/^\d{1,13}(?:\.\d{1,2}0{0,6})?$/.test(value)) return null
  const n = decimal(value)
  if (!n || n >= 1e13) return null
  return Math.round(n * 100) / 100 === n ? n : null
}

function adjustedPrice(value: unknown): number | null {
  if (typeof value === 'string' && !/^\d{1,9}(?:\.\d{1,6}0{0,2})?$/.test(value)) return null
  const n = decimal(value)
  if (!n || n >= 1e9) return null
  return Math.round(n * 1e6) / 1e6 === n ? n : null
}

function seconds(value: unknown) {
  const n = decimal(value)
  return n !== null && Number.isSafeInteger(n) ? n : null
}

function matches(fields: Fields, symbol: string) {
  // The reviewed quote schema has a single basis. A future explicit
  // adjustment marker must be checked before applying the existing label.
  return (
    !['adjustment', 'adjust', 'fq', 'adjustflag'].some(key => key in fields) &&
    [fields.code, fields.symbol].every(value => value == null || aShareSymbol(value) === symbol)
  )
}

function identity(envelope: Fields, latest: Fields): OnlineEvidence['identity'] {
  const echoes = [envelope.code, envelope.symbol, latest.code, latest.symbol].filter(
    (v): v is string => typeof v === 'string',
  )
  if (!echoes.length) return 'request-only'
  return echoes.some(v => v.trim().length > 6) ? 'market-and-code' : 'code-only'
}

function parseBar(raw: unknown, symbol: string, until: string, endpoint: Endpoint): OnlineBar | null {
  if (!object(raw) || !matches(raw, symbol)) return null
  if (raw.period !== undefined && raw.period !== 'day') return null
  const date = raw.date
  if (typeof date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(date) || date > until) return null
  const parsed = Date.parse(date)
  if (
    !Number.isFinite(parsed) ||
    new Date(parsed).toISOString().slice(0, 10) !== date ||
    date < '1990-12-01' ||
    session(date) === false
  )
    return null
  const [open, high, low, last] = [raw.open, raw.high, raw.low, raw.last].map(
    endpoint === 'kline' ? adjustedPrice : price,
  )
  if (!open || !high || !low || !last || high < Math.max(open, last) || low > Math.min(open, last))
    return null
  return {
    date,
    open,
    high,
    low,
    last,
    lots: decimal(raw.volume),
    amount: decimal(raw.amount),
    turnover: decimal(raw.turnover),
  }
}

function retryTime(s: unknown, now: number): number | undefined {
  const n = seconds(s)
  return n ? now + Math.min(n, 86400) * 1000 : undefined
}

type SeriesReply =
  | QuoteFailure
  | {
      ok: true
      retryAt?: number
      symbol: string
      requestedAt: number
      receivedAt: number
      checkedAt: number
      bars: OnlineBar[]
      identity: OnlineEvidence['identity']
      stale: boolean
      cacheSeconds: number | null
      degraded: boolean
    }

function readSeries(
  endpoint: Endpoint,
  data: unknown,
  symbol: string,
  now: number,
  timing?: Timing,
): SeriesReply {
  const invalid = { ok: false, issue: 'format' } as const
  if (aShareSymbol(symbol) !== symbol) return { ok: false, issue: 'symbol' }
  const requestedAt = timing?.requestedAt ?? now
  if (
    !Number.isSafeInteger(now) ||
    !Number.isSafeInteger(requestedAt) ||
    now < requestedAt ||
    requestedAt < 0 ||
    now >= CLOCK_LIMIT
  )
    return { ok: false, issue: 'clock' }
  if (!object(data)) return invalid
  const retryAt = retryTime(data.retry_after_s, now)
  if (data.ok === false) return { ok: false, issue: 'upstream', retryAt }
  if (
    data.ok !== true ||
    data.endpoint !== endpoint ||
    (data.period !== undefined && data.period !== 'day') ||
    !matches(data, symbol) ||
    (data.stale !== undefined && typeof data.stale !== 'boolean') ||
    (data.degraded !== undefined && typeof data.degraded !== 'boolean') ||
    !Array.isArray(data.data) ||
    data.data.length > 30
  )
    return invalid
  if (!data.data.length) return { ok: false, issue: 'empty', retryAt }
  const today = shanghaiStamp(now).slice(0, 10)
  const bars: OnlineBar[] = []
  for (const row of data.data) {
    const bar = parseBar(row, symbol, today, endpoint)
    if (!bar || (bars.length && bars.at(-1)!.date <= bar.date)) return invalid
    bars.push(bar)
  }
  const checkedAt = timing ? timing.clock() : now
  if (!Number.isSafeInteger(checkedAt) || checkedAt < now || checkedAt >= CLOCK_LIMIT)
    return { ok: false, issue: 'clock' }
  return {
    ok: true,
    retryAt,
    symbol,
    requestedAt,
    receivedAt: now,
    checkedAt,
    bars,
    identity: identity(data, data.data[0]),
    stale: data.stale === true,
    cacheSeconds: seconds(data.stale_age_s),
    degraded: data.degraded === true,
  }
}

function original(result: SeriesReply): QuoteReply {
  if (!result.ok) return result
  const {
    symbol,
    requestedAt,
    receivedAt,
    checkedAt,
    identity,
    bars,
    stale,
    cacheSeconds,
    degraded,
    retryAt,
  } = result
  return {
    ok: true,
    retryAt,
    quote: {
      symbol,
      receivedAt,
      evidence: {
        source: 'ashareapi/quote',
        scope: 'personal-display',
        requestedAt,
        checkedAt,
        eventAt: null,
        publishedAt: null,
        referenceClose: null,
        status: 'unknown',
        basis: 'unadjusted-per-guide',
        identity,
        ...calendar(bars),
      },
      bars,
      stale,
      cacheSeconds,
      degraded,
    },
  }
}

export function readQuote(data: unknown, symbol: string, now: number, timing?: Timing): QuoteReply {
  return original(readSeries('quote', data, symbol, now, timing))
}

async function body(response: Response, signal: AbortSignal): Promise<string | null> {
  if (!response.body) return null
  if (Number(response.headers.get('content-length')) > MAX_BYTES) {
    void response.body.cancel().catch(() => {})
    return null
  }
  const reader = response.body.getReader()
  // Some transports can deliver headers but stall indefinitely mid-body.
  const cancel = () => void reader.cancel().catch(() => {})
  signal.addEventListener('abort', cancel, { once: true })
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let size = 0
  let json = ''
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) return json + decoder.decode()
      if ((size += chunk.value.byteLength) > MAX_BYTES) {
        cancel()
        return null
      }
      json += decoder.decode(chunk.value, { stream: true })
    }
  } finally {
    signal.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}

// One manual lookup per user action. No fallback to a different provider,
// no scheduled reads, no API keys, no renderer-controlled URLs or headers.
export class QuoteReader {
  private calls: number[] = []
  private cooldown = 0
  private active?: AbortController
  private transport: Transport

  constructor(transport: Transport) {
    this.transport = transport
  }

  cancel() {
    this.active?.abort()
  }

  async get(input: unknown): Promise<QuoteReply> {
    return original(await this.lookup(input, 'quote'))
  }

  async adjusted(input: unknown): Promise<AdjustedReply> {
    const result = await this.lookup(input, 'kline')
    if (!result.ok) return result
    const { ok, retryAt, bars, ...meta } = result
    return {
      ok,
      retryAt,
      history: {
        ...meta,
        source: 'ashareapi/kline',
        basis: 'forward-per-guide',
        scope: 'personal-display',
        bars: bars.map(({ date, open, high, low, last }) => ({ date, open, high, low, last })),
      },
    }
  }

  private async lookup(input: unknown, endpoint: Endpoint): Promise<SeriesReply> {
    const symbol = aShareSymbol(input)
    if (!symbol) return { ok: false, issue: 'symbol' }
    if (this.active) return { ok: false, issue: 'busy' }
    const now = Date.now()
    this.calls = this.calls.filter(at => at > now - MINUTE)
    if (this.calls.length >= 5) this.cooldown = Math.max(this.cooldown, this.calls[0] + MINUTE)
    if (this.cooldown > now) return { ok: false, issue: 'limit', retryAt: this.cooldown }

    const code = symbol.slice(-2).toLowerCase() + symbol.slice(0, 6)
    const request = new AbortController()
    this.active = request
    this.calls.push(now)
    let expired = false
    const timer = setTimeout(() => {
      expired = true
      request.abort()
    }, TIMEOUT)
    try {
      const url =
        endpoint === 'kline'
          ? 'https://api.ashareapi.com/v1/kline?code=' + code + '&period=day&count=30'
          : 'https://api.ashareapi.com/v1/quote?code=' + code
      const response = await this.transport(url, {
        method: 'GET',
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        signal: request.signal,
      })
      request.signal.throwIfAborted()
      const received = Date.now()
      const retry = response.headers.get('retry-after')
      if (retry) {
        const after = /^\d+$/.test(retry) ? (retryTime(retry, received) ?? 0) : Date.parse(retry)
        if (after > received) this.cooldown = Math.min(received + 86400_000, after)
      }
      if (response.status === 429) this.cooldown = Math.max(this.cooldown, received + MINUTE)
      if (!response.ok || response.redirected) {
        void response.body?.cancel().catch(() => {})
        return {
          ok: false,
          issue: response.status === 429 ? 'limit' : 'unavailable',
          retryAt: this.cooldown > received ? this.cooldown : undefined,
        }
      }
      const raw = await body(response, request.signal).catch(() => null)
      request.signal.throwIfAborted()
      const complete = Date.now()
      let data: unknown = null
      if (raw !== null) {
        try {
          data = JSON.parse(raw)
        } catch {
          return { ok: false, issue: 'format' }
        }
      }
      const reply = readSeries(endpoint, data, symbol, complete, { requestedAt: now, clock: Date.now })
      if (reply.retryAt) this.cooldown = Math.max(this.cooldown, reply.retryAt)
      return this.cooldown > received ? { ...reply, retryAt: this.cooldown } : reply
    } catch {
      return { ok: false, issue: expired ? 'timeout' : request.signal.aborted ? 'cancelled' : 'network' }
    } finally {
      clearTimeout(timer)
      request.abort()
      this.active = undefined
    }
  }
}
