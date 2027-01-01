import {
  activityUnits,
  aShareSymbol,
  indices,
  isSessionPair,
  longSession,
  type LongBasis,
  type LongReply,
  quoteSession as session,
  shanghaiStamp,
  type AdjustedReply,
  type BreadthReply,
  type ClosingKind,
  type ClosingReply,
  type DailyReply,
  type DirectoryEntry,
  type DirectoryReply,
  type Exchange,
  type GroupReply,
  type Instrument,
  type IndexCode,
  type OnlineBar,
  type OnlineEvidence,
  type QuoteGroup,
  type QuoteConnection,
  type QuoteFailure,
  type QuoteReply,
  type ReferenceHistory,
  type ReferenceReply,
} from '@stock/contracts'
import { tableDate, type SessionReply, type SessionFactorReply } from '@stock/contracts'
import { readMarketFactors } from './marketFactors'
import { readMarketTable } from './marketTable'
import { closingReport } from './marketClose'
import type { DayReply, MinuteReply } from '@stock/contracts'
import { readMinutes } from './minuteArchive'
import type { SnapshotReply } from '@stock/contracts'
import { readSnapshot } from './stockSnapshot'
import { archiveRequest, stockRequest, marketEndpoint } from './wmshare'
import { dayFile, dayPath, dailyDownload, readDayFile } from './dayReference'

const MAX_BYTES = 128 * 1024
const MINUTE = 60_000
const TIMEOUT = 12_000
const DAY = 86_400_000
const CLOCK_LIMIT = Date.UTC(10000, 0, 1) - 8 * 3_600_000
type Transport = (url: string, init: RequestInit) => Promise<Response>
type Fields = Record<string, unknown>
type Endpoint = 'quote' | 'kline'
type Timing = { requestedAt: number; clock: () => number }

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

// A decimal encoded as a string must survive conversion to the number in
// OnlineBar. Never compare a quantity that was rounded to the next cent or lot.
function quantity(value: unknown) {
  const n = decimal(value)
  if (n === null || typeof value !== 'string') return n
  const [whole, part = ''] = value.split('.')
  return activityUnits(n) === BigInt(whole + part.padEnd(8, '0')) ? n : null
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
    lots: quantity(raw.volume),
    amount: quantity(raw.amount),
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

function forwardReply(result: SeriesReply): AdjustedReply {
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

function breadthCount(value: unknown): number | null {
  return typeof value === 'string' && /^(?:0|[1-9]\d{0,5})$/.test(value) ? Number(value) : null
}

function readReference(
  doc: unknown,
  symbol: string,
  now: number,
  timing: Timing,
  kind?: Instrument['kind'],
): ReferenceReply
function readReference(
  doc: unknown,
  symbol: string,
  now: number,
  timing: Timing,
  kind: { adjust: LongBasis },
): LongReply
function readReference(
  doc: unknown,
  symbol: string,
  now: number,
  { requestedAt, clock }: Timing,
  kind?: Instrument['kind'] | { adjust: LongBasis },
): ReferenceReply | LongReply {
  const extended = typeof kind === 'object'
  const basis = extended ? kind.adjust : 'none'
  const invalid = { ok: false, issue: 'format' } as const
  if (
    !Number.isSafeInteger(now) ||
    !Number.isSafeInteger(requestedAt) ||
    requestedAt < 0 ||
    now < requestedAt ||
    now >= CLOCK_LIMIT
  )
    return { ok: false, issue: 'clock' }
  if (!object(doc)) return invalid
  if (doc.error || doc.ok === false || (doc.code != null && doc.code !== 0 && doc.code !== 200))
    return { ok: false, issue: 'upstream' }
  const data = doc.data
  if (!object(data)) return invalid
  // A response code on the envelope is not an instrument identifier.
  const envelope = { symbol: doc.symbol }
  for (const part of [doc, data]) {
    if (
      (part.period !== undefined && part.period !== '1d') ||
      (part.adjust !== undefined && part.adjust !== basis) ||
      ['adjustment', 'adjustflag', 'fq'].some(k => Object.hasOwn(part, k)) ||
      (part.stale !== undefined && typeof part.stale !== 'boolean') ||
      (part.degraded !== undefined && typeof part.degraded !== 'boolean') ||
      (part.ok !== undefined && part.ok !== true) ||
      part.error
    )
      return invalid
  }
  const index = kind === 'index'
  if (
    kind &&
    [doc, data].some(item =>
      ['market', 'exchange', 'ticker', 'instrument', 'type', 'symbols', 'currency'].some(k =>
        Object.hasOwn(item, k),
      ),
    )
  )
    return invalid
  if (index) {
    if (
      !Object.hasOwn(indices, symbol) ||
      [doc.symbol, data.symbol, data.code].some(value => value != null && value !== symbol)
    )
      return invalid
  } else if (!matches(envelope, symbol) || !matches({ code: data.code, symbol: data.symbol }, symbol))
    return invalid
  const { timestamp, open, high, low, close } = data
  if (
    !Array.isArray(timestamp) ||
    timestamp.length > (extended ? 1000 : kind ? 250 : 30) ||
    ![open, high, low, close].every(v => Array.isArray(v) && v.length === timestamp.length)
  )
    return invalid
  if (!timestamp.length) return { ok: false, issue: 'empty' }
  const bars: ReferenceHistory['bars'] = []
  const today = shanghaiStamp(now).slice(0, 10)
  for (let i = 0; i < timestamp.length; i++) {
    const t = timestamp[i]
    if (!Number.isSafeInteger(t) || t < 1e12 || t >= 4e12) return invalid
    const date = shanghaiStamp(t).slice(0, 10)
    if (
      date > today ||
      (extended ? longSession : session)(date) === false ||
      (bars.length && bars.at(-1)!.date >= date)
    )
      return invalid
    const prices = [open, high, low, close].map(column => {
      const n = (column as unknown[])[i]
      // Ratio-adjusted prices are derived. Never round them to a tradable unit
      // or use this wider numeric contract for original prices.
      if (basis === 'forward')
        return typeof n === 'number' && Number.isFinite(n) && n >= 0.000001 && n < 1e9 ? n : null
      if (index)
        return typeof n === 'number' && n > 0 && n < 1e9 && Math.round(n * 1000) / 1000 === n ? n : null
      return typeof n === 'number' ? price(n) : null
    })
    const [o, h, l, c] = prices
    if (!o || !h || !l || !c || l > Math.min(o, c) || h < Math.max(o, c)) return invalid
    bars.push({ date, open: o, high: h, low: l, last: c })
  }
  const checkedAt = clock()
  if (!Number.isSafeInteger(checkedAt) || checkedAt < now || checkedAt >= CLOCK_LIMIT)
    return { ok: false, issue: 'clock' }
  const common = {
    symbol,
    scope: 'personal-display' as const,
    source: 'tickflow-free/klines' as const,
    requestedAt,
    receivedAt: now,
    checkedAt,
    identity: identity(envelope, data),
    stale: doc.stale === true || data.stale === true,
    degraded: doc.degraded === true || data.degraded === true,
    cacheSeconds: null,
    bars: bars.reverse(),
  }
  if (extended)
    return {
      ok: true,
      history: {
        ...common,
        kind: 'long',
        basis: basis === 'none' ? 'unadjusted-per-request' : 'ratio-forward-per-request',
        basisEcho: doc.adjust === basis || data.adjust === basis,
      },
    }
  const history: ReferenceHistory = { ...common, basis: 'unadjusted-per-request' }
  // Keep daily index/long history and adjusted series outside this contract.
  if (kind === undefined) {
    const read = (column: unknown, i: number) => {
      if (!Array.isArray(column) || column.length !== bars.length) return null
      const value: unknown = column[bars.length - 1 - i]
      return typeof value === 'number' && activityUnits(value) !== null ? value : null
    }
    history.activity = history.bars.map(({ date }, i) => ({
      date,
      volume: read(data.volume, i),
      amount: read(data.amount, i),
    }))
  }
  return { ok: true, history }
}

// Only the reviewed top-level structured row is numeric evidence. Ignore rendered
// markdown, other tables and the source's rounded percentage with an unknown denominator.
function readBreadth(data: unknown, now: number, { requestedAt, clock }: Timing): BreadthReply {
  const invalid = { ok: false, issue: 'format' } as const
  if (
    !Number.isSafeInteger(now) ||
    !Number.isSafeInteger(requestedAt) ||
    requestedAt < 0 ||
    now < requestedAt ||
    now >= CLOCK_LIMIT
  )
    return { ok: false, issue: 'clock' }
  if (!object(data)) return invalid
  const retryAt = retryTime(data.retry_after_s, now)
  if (data.ok === false) return { ok: false, issue: 'upstream', retryAt }
  if (
    data.ok !== true ||
    data.endpoint !== 'changedist' ||
    (data.stale !== undefined && typeof data.stale !== 'boolean') ||
    (data.degraded !== undefined && typeof data.degraded !== 'boolean') ||
    !Array.isArray(data.structured) ||
    data.structured.length !== 1 ||
    !object(data.structured[0])
  )
    return invalid
  const row = data.structured[0]
  const up = breadthCount(row.上涨)
  const down = breadthCount(row.下跌)
  const flat = breadthCount(row.平盘)
  const suspended = breadthCount(row.停牌)
  const limitUp = breadthCount(row.涨停)
  const limitDown = breadthCount(row.跌停)
  if (
    up === null ||
    down === null ||
    flat === null ||
    suspended === null ||
    limitUp === null ||
    limitDown === null ||
    limitUp > up ||
    limitDown > down
  )
    return invalid
  if (up + flat + down === 0) return { ok: false, issue: 'empty', retryAt }
  const checkedAt = clock()
  if (!Number.isSafeInteger(checkedAt) || checkedAt < now || checkedAt >= CLOCK_LIMIT)
    return { ok: false, issue: 'clock' }
  return {
    ok: true,
    retryAt,
    market: {
      source: 'ashareapi/changedist',
      scope: 'personal-display',
      requestedAt,
      receivedAt: now,
      checkedAt,
      sessionDate: null,
      eventAt: null,
      stale: data.stale === true,
      degraded: data.degraded === true,
      cacheSeconds: seconds(data.stale_age_s),
      up,
      flat,
      down,
      suspended,
      limitUp,
      limitDown,
    },
  }
}

export function readMarketClose(
  data: unknown,
  kind: ClosingKind,
  now: number,
  { requestedAt, clock }: Timing,
): ClosingReply {
  if (
    !Number.isSafeInteger(now) ||
    !Number.isSafeInteger(requestedAt) ||
    requestedAt < 0 ||
    now < requestedAt ||
    now >= CLOCK_LIMIT
  )
    return { ok: false, issue: 'clock' }
  const invalid = { ok: false, issue: 'format' } as const
  if (!object(data)) return invalid
  const retryAt = retryTime(data.retry_after_s, now)
  if (data.ok === false) return { ok: false, issue: 'upstream', retryAt }
  if (
    data.ok !== true ||
    (kind !== 'trade' && kind !== 'updown') ||
    [data.stale, data.degraded].some(v => v !== undefined && typeof v !== 'boolean')
  )
    return invalid
  const parsed = closingReport(data, kind, shanghaiStamp(requestedAt).slice(0, 10))
  if (!parsed) return invalid
  const checkedAt = clock()
  if (!Number.isSafeInteger(checkedAt) || checkedAt < now || checkedAt >= CLOCK_LIMIT)
    return { ok: false, issue: 'clock' }
  return {
    ok: true,
    retryAt,
    market: {
      ...parsed,
      source: 'ashareapi/market-overview',
      scope: 'personal-display',
      eventAt: null,
      requestedAt,
      receivedAt: now,
      checkedAt,
      stale: data.stale === true,
      degraded: data.degraded === true,
      cacheSeconds: seconds(data.stale_age_s),
    },
  }
}

function listingDate(ext: unknown, today: string): string | null {
  const day = object(ext) ? ext.listing_date : null
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day < '1990-01-01' || day > today)
    return null
  const ms = Date.parse(day)
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(day + 'T') ? day : null
}

export function readDirectory(
  data: unknown,
  market: Exchange,
  now: number,
  timing: Timing,
): DirectoryReply {
  const invalid = { ok: false, issue: 'format' } as const
  const { requestedAt, clock } = timing
  if (
    !Number.isSafeInteger(now) ||
    now >= CLOCK_LIMIT ||
    !Number.isSafeInteger(requestedAt) ||
    requestedAt < 0 ||
    requestedAt > now
  )
    return { ok: false, issue: 'clock' }
  if (!object(data)) return invalid
  if (data.error || data.ok === false || data.stale === true || data.degraded === true)
    return { ok: false, issue: 'upstream' }
  if (
    data.exchange !== market ||
    !Array.isArray(data.data) ||
    data.data.length > 8192 ||
    data.count !== data.data.length
  )
    return invalid
  const seen = new Set<string>()
  const entries: DirectoryEntry[] = []
  const today = shanghaiStamp(now).slice(0, 10)
  for (const row of data.data) {
    if (
      !object(row) ||
      row.type !== 'stock' ||
      row.exchange !== market ||
      row.region !== 'CN' ||
      typeof row.code !== 'string' ||
      !/^\d{6}$/.test(row.code) ||
      typeof row.symbol !== 'string' ||
      row.symbol !== row.code + '.' + market ||
      seen.has(row.code)
    )
      return invalid
    seen.add(row.code)
    if (aShareSymbol(row.symbol) !== row.symbol) continue
    if (
      typeof row.name !== 'string' ||
      !row.name.trim() ||
      row.name.length > 32 ||
      /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>]/u.test(row.name)
    )
      return invalid
    entries.push({ symbol: row.symbol, name: row.name.trim(), listingDate: listingDate(row.ext, today) })
  }
  if (!entries.length) return { ok: false, issue: 'empty' }
  entries.sort((a, b) => (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0))
  const checkedAt = clock()
  if (!Number.isSafeInteger(checkedAt) || checkedAt < now || checkedAt >= CLOCK_LIMIT)
    return { ok: false, issue: 'clock' }
  return {
    ok: true,
    directory: {
      source: 'tickflow-free/instruments',
      scope: 'personal-display',
      market,
      requestedAt,
      receivedAt: now,
      checkedAt,
      excluded: seen.size - entries.length,
      entries,
    },
  }
}

const disrupted = Symbol('incomplete body')
async function body(
  response: Response,
  signal: AbortSignal,
  limit: number,
): Promise<string | null | typeof disrupted> {
  if (!response.body) return null
  if (Number(response.headers.get('content-length')) > limit) {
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
      const chunk = await reader.read().catch(() => null)
      if (!chunk) return disrupted
      if (chunk.done) return json + decoder.decode()
      if ((size += chunk.value.byteLength) > limit) {
        cancel()
        return null
      }
      json += decoder.decode(chunk.value, { stream: true })
    }
  } catch {
    // Invalid UTF-8 is a format error, even when it crosses two chunks.
    cancel()
    return null
  } finally {
    signal.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}

const wireSymbol = (symbol: string) => symbol.slice(-2).toLowerCase() + symbol.slice(0, 6)

function groupSymbols(input: unknown): string[] | null {
  if (!Array.isArray(input) || input.length < 2 || input.length > 5) return null
  const symbols: string[] = []
  for (const item of input) {
    const symbol = aShareSymbol(item)
    if (!symbol || symbols.includes(symbol)) return null
    symbols.push(symbol)
  }
  return symbols
}

// Require a market-prefixed echo on *every* bar. An omitted ticker is a
// gap. A wrong ticker or malformed price invalidates the entire response.
export function readGroup(data: unknown, input: unknown, now: number, timing: Timing): GroupReply {
  const symbols = groupSymbols(input)
  const invalid = { ok: false, issue: 'format' } as const
  if (!symbols) return { ok: false, issue: 'symbol' }
  if (!object(data)) return invalid
  const retryAt = retryTime(data.retry_after_s, now)
  if (data.ok === false) return { ok: false, issue: 'upstream', retryAt }
  if (
    ['code', 'codes', 'symbol', 'symbols', 'market', 'exchange', 'error', 'errors', 'partial'].some(
      k => k in data,
    ) ||
    !Array.isArray(data.data) ||
    data.data.length > symbols.length * 30
  )
    return invalid
  const groups = new Map(symbols.map(symbol => [wireSymbol(symbol), [] as Fields[]]))
  for (const row of data.data) {
    if (
      !object(row) ||
      typeof row.symbol !== 'string' ||
      ['code', 'market', 'exchange', 'stale', 'degraded', 'stale_age_s'].some(k => k in row)
    )
      return invalid
    const list = groups.get(row.symbol)
    if (!list || list.length >= 30) return invalid
    list.push(row)
  }
  const rows: QuoteGroup['rows'] = []
  const { requestedAt } = timing
  for (const symbol of symbols) {
    const reply = original(
      readSeries('quote', { ...data, data: groups.get(wireSymbol(symbol)) }, symbol, now, {
        requestedAt,
        clock: () => now,
      }),
    )
    if (!reply.ok && reply.issue !== 'empty') return reply
    rows.push({ symbol, quote: reply.ok ? reply.quote : null })
  }
  if (!rows.some(row => row.quote)) return { ok: false, issue: 'empty', retryAt }
  const checkedAt = timing.clock()
  if (!Number.isSafeInteger(checkedAt) || checkedAt < now || checkedAt >= CLOCK_LIMIT)
    return { ok: false, issue: 'clock' }
  for (const { quote } of rows) {
    if (quote) {
      quote.evidence.checkedAt = checkedAt
      quote.evidence.groupSize = symbols.length
    }
  }
  return { ok: true, group: { requestedAt, receivedAt: now, checkedAt, rows }, retryAt }
}

// Only exact, finite Chromium error labels carry a more specific hint.
// An unfamiliar label still says where the operation failed. Never infer
// a cause from a URL, third-party response body, stack trace or substring.
function openingFailure(error: unknown): QuoteConnection {
  const fallback = 'before-response'
  if (!(error instanceof Error)) return fallback
  const message = Object.getOwnPropertyDescriptor(error, 'message')?.value
  if (typeof message !== 'string') return fallback
  switch (message) {
    case 'net::ERR_INTERNET_DISCONNECTED':
      return 'offline'
    case 'net::ERR_NAME_NOT_RESOLVED':
    case 'net::ERR_DNS_TIMED_OUT':
      return 'dns'
    case 'net::ERR_PROXY_CONNECTION_FAILED':
    case 'net::ERR_TUNNEL_CONNECTION_FAILED':
      return 'proxy'
    case 'net::ERR_CERT_AUTHORITY_INVALID':
    case 'net::ERR_CERT_DATE_INVALID':
    case 'net::ERR_CERT_COMMON_NAME_INVALID':
    case 'net::ERR_CERT_REVOKED':
      return 'certificate'
    case 'net::ERR_CONNECTION_CLOSED':
    case 'net::ERR_NETWORK_CHANGED':
    case 'net::ERR_CONNECTION_RESET':
      return 'disconnected'
    case 'net::ERR_ADDRESS_UNREACHABLE':
    case 'net::ERR_CONNECTION_REFUSED':
      return 'unreachable'
    case 'net::ERR_TIMED_OUT':
    case 'net::ERR_CONNECTION_TIMED_OUT':
      return 'start-timeout'
    default:
      return fallback
  }
}

// One manual lookup per user action. No fallback to a different provider,
// no scheduled reads, no API keys, no renderer-controlled URLs or headers.
export class QuoteReader {
  private calls: number[] = []
  private daily: number[] = []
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

  async group(input: unknown): Promise<GroupReply> {
    const symbols = groupSymbols(input)
    if (!symbols) return { ok: false, issue: 'symbol' }
    return this.request(
      'https://api.ashareapi.com/v1/quote?code=' + symbols.map(wireSymbol).join(','),
      (data, now, timing) => readGroup(data, symbols, now, timing),
    )
  }

  async directory(market: unknown): Promise<DirectoryReply> {
    if (market !== 'SH' && market !== 'SZ') return { ok: false, issue: 'symbol' }
    return this.request(
      'https://free-api.tickflow.org/v1/exchanges/' + market + '/instruments?type=stock',
      (data, now, timing) => readDirectory(data, market, now, timing),
      2 * 1024 * 1024,
    )
  }

  async adjusted(input: unknown): Promise<AdjustedReply> {
    const result = await this.lookup(input, 'kline')
    return forwardReply(result)
  }

  async rangeAdjusted(input: unknown): Promise<AdjustedReply> {
    const now = Date.now()
    if (!Number.isSafeInteger(now) || now <= 0 || now >= CLOCK_LIMIT)
      return { ok: false, issue: 'clock' }
    if (!isSessionPair(input, shanghaiStamp(now).slice(0, 10))) return { ok: false, issue: 'symbol' }
    const { symbol, start, end } = input
    const url =
      'https://api.ashareapi.com/v1/kline?code=' +
      wireSymbol(symbol) +
      '&period=day&count=2&start=' +
      start +
      '&end=' +
      end
    const result = await this.request(url, (data, received, timing): SeriesReply => {
      const reply = readSeries('kline', data, symbol, received, timing)
      if (!reply.ok) return reply
      const { bars, retryAt } = reply
      if (end >= shanghaiStamp(timing.requestedAt).slice(0, 10))
        return { ok: false, issue: 'clock', retryAt }
      if (
        !object(data) ||
        (data.range_capped !== undefined && data.range_capped !== false) ||
        bars.length !== 2 ||
        bars[0].date !== end ||
        bars[1].date !== start
      )
        return { ok: false, issue: 'format', retryAt }
      return reply
    })
    return forwardReply(result)
  }

  breadth(): Promise<BreadthReply> {
    return this.request('https://api.ashareapi.com/v1/changedist', readBreadth)
  }

  async marketClose(kind: unknown): Promise<ClosingReply> {
    if (kind !== 'trade' && kind !== 'updown') return { ok: false, issue: 'format' }
    return this.request(
      'https://api.ashareapi.com/v1/market-overview?type=' + kind,
      (data, now, timing) => readMarketClose(data, kind, now, timing),
    )
  }

  async stockSnapshot(input: unknown): Promise<SnapshotReply> {
    const item = stockRequest(input)
    if (!item) return { ok: false, issue: 'symbol' }
    return this.request(
      marketEndpoint,
      (data, received, timing) => readSnapshot(data, item.symbol, received, timing),
      MAX_BYTES,
      { marketBody: item.body },
    )
  }

  async minuteArchive(input: unknown): Promise<MinuteReply> {
    const item = archiveRequest(input, Date.now())
    if (!item) return { ok: false, issue: 'symbol' }
    return this.request(
      marketEndpoint,
      (data, received, timing) => readMinutes(data, item.query, received, timing),
      512 * 1024,
      { marketBody: item.body },
    )
  }

  async marketFactors(input: unknown): Promise<SessionFactorReply> {
    if (!tableDate(input, Date.now())) return { ok: false, issue: 'symbol' }
    const path = '/adj_factor/date/' + input.replaceAll('-', '') + '.csv'
    return this.request(
      'https://money-tree.eyunzhu.com' + path + '?response=json',
      (data, now, timing, signal) => readMarketFactors(data, input, now, timing, signal),
      2 * 1024 * 1024,
      { path },
    )
  }

  async marketTable(input: unknown): Promise<SessionReply> {
    if (!tableDate(input, Date.now())) return { ok: false, issue: 'symbol' }
    const path = '/daily_kline/date/' + input.replaceAll('-', '') + '.csv'
    return this.request(
      'https://money-tree.eyunzhu.com' + path + '?response=json',
      (data, now, timing, signal) => readMarketTable(data, input, now, timing, signal),
      4 * 1024 * 1024,
      { path },
    )
  }

  async dayReference(input: unknown): Promise<DayReply> {
    const query = dayFile(input)
    if (!query) return { ok: false, issue: 'symbol' }
    const path = dayPath(query)
    return this.request(
      'https://money-tree.eyunzhu.com' + path + '?response=json',
      (data, now, timing, signal) => readDayFile(data, query, now, timing, signal),
      4 * 1024 * 1024,
      { path },
    )
  }

  async reference(input: unknown): Promise<ReferenceReply> {
    const symbol = aShareSymbol(input)
    if (!symbol) return { ok: false, issue: 'symbol' }
    return this.request(
      'https://free-api.tickflow.org/v1/klines?symbol=' + symbol + '&period=1d&count=30&adjust=none',
      (data, now, timing) => readReference(data, symbol, now, timing),
    )
  }

  async history(input: unknown): Promise<DailyReply> {
    const invalid = { ok: false, issue: 'symbol' } as const
    if (!object(input) || Object.keys(input).length !== 2 || typeof input.symbol !== 'string')
      return invalid
    let target: Instrument
    if (input.kind === 'stock' && aShareSymbol(input.symbol) === input.symbol)
      target = { kind: 'stock', symbol: input.symbol }
    else if (input.kind === 'index' && Object.hasOwn(indices, input.symbol))
      target = { kind: 'index', symbol: input.symbol as IndexCode }
    else return invalid
    const url =
      'https://free-api.tickflow.org/v1/klines?symbol=' +
      target.symbol +
      '&period=1d&count=250&adjust=none'
    return this.request(url, (data, now, timing): DailyReply => {
      const reply = readReference(data, target.symbol, now, timing, target.kind)
      if (!reply.ok) return reply
      return { ok: true, history: { ...reply.history, ...target } }
    })
  }

  async longHistory(input: unknown): Promise<LongReply> {
    if (
      !object(input) ||
      Object.keys(input).length !== 2 ||
      !Object.hasOwn(input, 'symbol') ||
      !Object.hasOwn(input, 'adjust') ||
      typeof input.symbol !== 'string' ||
      aShareSymbol(input.symbol) !== input.symbol ||
      (input.adjust !== 'none' && input.adjust !== 'forward')
    )
      return { ok: false, issue: 'symbol' }
    const { symbol, adjust } = input
    const url =
      'https://free-api.tickflow.org/v1/klines?symbol=' +
      symbol +
      '&period=1d&count=1000&adjust=' +
      adjust
    return this.request(
      url,
      (data, now, timing) => readReference(data, symbol, now, timing, { adjust }),
      512 * 1024,
    )
  }

  private async lookup(input: unknown, endpoint: Endpoint): Promise<SeriesReply> {
    const symbol = aShareSymbol(input)
    if (!symbol) return { ok: false, issue: 'symbol' }
    const code = wireSymbol(symbol)
    const url =
      endpoint === 'kline'
        ? 'https://api.ashareapi.com/v1/kline?code=' + code + '&period=day&count=30'
        : 'https://api.ashareapi.com/v1/quote?code=' + code
    return this.request(url, (data, now, timing) => readSeries(endpoint, data, symbol, now, timing))
  }

  private async request<T extends { ok: true; retryAt?: number }>(
    url: string,
    parse: (
      data: unknown,
      now: number,
      timing: Timing,
      signal: AbortSignal,
    ) => T | QuoteFailure | Promise<T | QuoteFailure>,
    limit = MAX_BYTES,
    kind?: { path: string } | { marketBody: string },
  ): Promise<T | QuoteFailure> {
    const path = kind && 'path' in kind ? kind.path : undefined
    const marketBody = kind && 'marketBody' in kind ? kind.marketBody : undefined
    if ((url === marketEndpoint) !== Boolean(marketBody)) return { ok: false, issue: 'format' }
    if (this.active) return { ok: false, issue: 'busy' }
    const now = Date.now()
    this.calls = this.calls.filter(at => at > now - MINUTE)
    if (this.calls.length >= 5) this.cooldown = Math.max(this.cooldown, this.calls[0] + MINUTE)
    if (this.cooldown > now) return { ok: false, issue: 'limit', retryAt: this.cooldown }

    if (path) {
      if (!Number.isSafeInteger(now) || now <= 0 || now >= CLOCK_LIMIT || now < (this.daily.at(-1) ?? 0))
        return { ok: false, issue: 'clock' }
      this.daily = this.daily.filter(t => t > now - DAY)
      const hour = this.daily.filter(t => t > now - 60 * MINUTE)
      // One anonymous file ticket per user request. No renewal or retry.
      const next = Math.max(
        hour.length >= 50 ? hour[0] + 60 * MINUTE : 0,
        this.daily.length >= 200 ? this.daily[0] + DAY : 0,
      )
      if (next > now) return { ok: false, issue: 'limit', retryAt: next }
      this.daily.push(now)
    }
    const request = new AbortController()
    this.active = request
    this.calls.push(now)
    let expired = false
    let headers = false
    let checking = false
    const failure = (issue: QuoteFailure['issue'], reason?: QuoteConnection): QuoteFailure => ({
      ok: false,
      issue,
      ...(reason
        ? {
            connection: {
              source: marketBody
                ? 'wmshare'
                : path
                  ? 'moneytree'
                  : url.startsWith('https://free-api.tickflow.org/')
                    ? ('tickflow' as const)
                    : ('ashareapi' as const),
              reason,
            },
          }
        : {}),
      ...(this.cooldown > Date.now() ? { retryAt: this.cooldown } : {}),
    })
    const timer = setTimeout(() => {
      expired = true
      request.abort()
    }, TIMEOUT)
    try {
      let urlForStep = url
      for (let step = 0; step <= (path ? 1 : 0); step++) {
        request.signal.throwIfAborted()
        checking = false
        headers = false
        const response = await this.transport(urlForStep, {
          ...(marketBody
            ? {
                method: 'POST',
                body: marketBody,
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              }
            : { method: 'GET' }),
          credentials: 'omit',
          redirect: 'error',
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
          signal: request.signal,
        })
        request.signal.throwIfAborted()
        headers = true
        const received = Date.now()
        const retry = response.headers.get('retry-after')
        if (retry) {
          const after = /^\d+$/.test(retry) ? (retryTime(retry, received) ?? 0) : Date.parse(retry)
          if (after > received) this.cooldown = Math.min(received + 86400_000, after)
        }
        if (response.status === 429) this.cooldown = Math.max(this.cooldown, received + MINUTE)
        if (!response.ok || response.redirected) {
          void response.body?.cancel().catch(() => {})
          if (response.status === 429) return failure('limit')
          const denied = response.status === 401 || response.status === 403
          return failure(
            'unavailable',
            denied ? 'denied' : response.status >= 500 && response.status < 600 ? 'service' : undefined,
          )
        }
        if (
          marketBody &&
          (response.status !== 200 ||
            response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !==
              'application/json')
        ) {
          void response.body?.cancel().catch(() => {})
          return failure('format')
        }
        const download = path && step === 1
        const raw = await body(response, request.signal, path && !download ? 12 * 1024 : limit)
        request.signal.throwIfAborted()
        if (raw === disrupted) return failure('network', 'reading')
        checking = true
        const complete = Date.now()
        let data: unknown = raw
        if (raw !== null && !download) {
          try {
            data = JSON.parse(raw)
          } catch {
            return failure('format')
          }
        }
        if (path && !download) {
          const destination = dailyDownload(data, path, complete)
          if (!destination || this.cooldown > complete)
            return failure(this.cooldown > complete ? 'limit' : 'format')
          urlForStep = destination
          continue
        }
        const reply = await parse(data, complete, { requestedAt: now, clock: Date.now }, request.signal)
        request.signal.throwIfAborted()
        if (reply.retryAt) this.cooldown = Math.max(this.cooldown, reply.retryAt)
        return this.cooldown > received ? { ...reply, retryAt: this.cooldown } : reply
      }
      return failure('format')
    } catch (error) {
      if (expired) return failure('timeout', headers ? 'read-timeout' : 'start-timeout')
      if (request.signal.aborted) return failure('cancelled')
      if (checking) return failure('format')
      const reason = headers ? 'reading' : openingFailure(error)
      return failure(reason === 'start-timeout' ? 'timeout' : 'network', reason)
    } finally {
      clearTimeout(timer)
      request.abort()
      this.active = undefined
    }
  }
}
