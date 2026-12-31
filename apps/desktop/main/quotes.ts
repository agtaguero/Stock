import { aShareSymbol, shanghaiStamp, type OnlineBar, type QuoteReply } from '@stock/contracts'

const MAX_BYTES = 128 * 1024
const MINUTE = 60_000
const TIMEOUT = 12_000
type Transport = (url: string, init: RequestInit) => Promise<Response>
type Fields = Record<string, unknown>

function object(value: unknown): value is Fields {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

// Do not coerce blanks, booleans, exponent strings, or missing figures to zero.
function decimal(value: unknown): number | null {
  if (typeof value === 'string' && /^\d{1,16}(?:\.\d{1,8})?$/.test(value)) value = Number(value)
  return typeof value === 'number' && value >= 0 && value <= Number.MAX_SAFE_INTEGER ? value : null
}

function seconds(value: unknown) {
  const n = decimal(value)
  return n !== null && Number.isSafeInteger(n) ? n : null
}

function matches(fields: Fields, symbol: string) {
  return [fields.code, fields.symbol].every(value => value == null || aShareSymbol(value) === symbol)
}

function parseBar(raw: unknown, symbol: string, until: string): OnlineBar | null {
  if (!object(raw) || !matches(raw, symbol)) return null
  const date = raw.date
  if (typeof date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(date) || date > until) return null
  const parsed = Date.parse(date)
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== date) return null
  const [open, high, low, last] = [raw.open, raw.high, raw.low, raw.last].map(decimal)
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

export function readQuote(data: unknown, symbol: string, now: number): QuoteReply {
  const invalid = { ok: false, issue: 'format' } as const
  if (!object(data)) return invalid
  const retryAt = retryTime(data.retry_after_s, now)
  if (data.ok === false) return { ok: false, issue: 'upstream', retryAt }
  if (
    data.ok !== true ||
    data.endpoint !== 'quote' ||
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
    const bar = parseBar(row, symbol, today)
    if (!bar || (bars.length && bars.at(-1)!.date <= bar.date)) return invalid
    bars.push(bar)
  }
  return {
    ok: true,
    retryAt,
    quote: {
      symbol,
      receivedAt: now,
      bars,
      stale: data.stale === true,
      cacheSeconds: seconds(data.stale_age_s),
      degraded: data.degraded === true,
    },
  }
}

async function body(response: Response, signal: AbortSignal): Promise<unknown> {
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
      if (chunk.done) return JSON.parse(json + decoder.decode())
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
      const response = await this.transport('https://api.ashareapi.com/v1/quote?code=' + code, {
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
      const data = await body(response, request.signal).catch(() => null)
      request.signal.throwIfAborted()
      const reply = readQuote(data, symbol, Date.now())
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
