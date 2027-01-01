import {
  aShareSymbol,
  quoteSession,
  publishedQuoteYear,
  shanghaiStamp,
  type DayQuery,
  type DayReply,
  type OriginDay,
  type FactorDay,
  type FileCheck,
} from '@stock/contracts'

export const originalHeader = 'symbol,trade_date,open,high,low,close,pre_close,change,pct_chg,vol,amount'
const factors = 'symbol,trade_date,adj_factor'
const dayClockLimit = Date.UTC(10000, 0, 1) - 8 * 3_600_000

export function dayFile(input: unknown): DayQuery | null {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).length !== 2 ||
    !Object.hasOwn(input, 'symbol') ||
    !Object.hasOwn(input, 'file')
  )
    return null
  const { symbol, file } = input as Partial<DayQuery>
  return typeof symbol === 'string' &&
    aShareSymbol(symbol) === symbol &&
    (file === 'origin' || file === 'factor')
    ? { symbol, file }
    : null
}

export function dayPath(query: DayQuery) {
  return (
    (query.file === 'origin' ? '/daily_kline/origin/' : '/adj_factor/stock/') + query.symbol + '.csv'
  )
}

// Only follow a documented JSON reply for this single resource and HTTPS host.
// The temporary query stays in the main process for the immediate fetch.
export function dailyDownload(value: unknown, path: string, now: number): string | null {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !('code' in value) ||
    value.code !== 0 ||
    !('data' in value) ||
    !value.data ||
    typeof value.data !== 'object' ||
    Array.isArray(value.data)
  )
    return null
  const { url, expires_at: expiry, expires_in: life } = value.data as Record<string, unknown>
  const prefix = 'https://money-tree-data.eyunzhu.com' + path + '?'
  if (
    typeof url !== 'string' ||
    url.length > 4096 ||
    !url.startsWith(prefix) ||
    !/^[A-Za-z0-9%._~+=&/-]+$/.test(url.slice(prefix.length)) ||
    typeof expiry !== 'number' ||
    !Number.isSafeInteger(expiry) ||
    expiry * 1000 <= now ||
    typeof life !== 'number' ||
    !Number.isSafeInteger(life) ||
    life <= 0
  )
    return null
  return url
}

function price(raw: string) {
  const parts = /^(\d{1,6})(?:\.(\d{1,4})0*)?$/.exec(raw)
  if (!parts) return null
  const scaled = Number(parts[1]) * 10000 + Number((parts[2] ?? '').padEnd(4, '0'))
  return scaled > 0 ? scaled : null
}
export function originCandle(cols: string[], date: string): OriginDay | null {
  const [open, high, low, close, prior] = cols.slice(2, 7).map(price)
  if (
    open === null ||
    high === null ||
    low === null ||
    close === null ||
    (prior === null && cols[6] !== '') ||
    open > high ||
    close > high ||
    open < low ||
    close < low
  )
    return null
  return { date, open, high, low, close, prior }
}

// Prices are in fen. This file reports lots and thousands of yuan, both
// excluding after-hours trades. Never round away an incompatible unit.
export function fileQuantity(raw: string, places: 2 | 5) {
  const m = /^(\d{1,16})(?:\.(\d{1,12}))?$/.exec(raw)
  if (!m) return null
  const tail = m[2] ?? ''
  if (/[1-9]/.test(tail.slice(places))) return null
  const result = Number(m[1] + tail.slice(0, places).padEnd(places, '0'))
  return Number.isSafeInteger(result) ? result : null
}

function optionalQuantity(raw: string, places: 2 | 5) {
  if (raw === '') return null
  return fileQuantity(raw, places) ?? ('invalid' as const)
}

function effective(raw: string): boolean {
  return /^\d{1,10}(?:\.\d{1,12})?$/.test(raw) && /[1-9]/.test(raw)
}

const invalid = { ok: false, issue: 'format' } as const
const clockIssue = { ok: false, issue: 'clock' } as const
export async function readDayFile(
  data: unknown,
  query: DayQuery,
  receivedAt: number,
  timing: { requestedAt: number; clock: () => number },
  signal: AbortSignal,
): Promise<DayReply> {
  const { requestedAt } = timing
  if (
    ![requestedAt, receivedAt].every(t => Number.isSafeInteger(t) && t > 0 && t < dayClockLimit) ||
    requestedAt > receivedAt
  )
    return clockIssue
  if (typeof data !== 'string' || data.length > 4 * 1024 * 1024) return invalid
  const lines = data.replace(/^\uFEFF/, '').split(/\r?\n/)
  if (lines.at(-1) === '') lines.pop()
  const isPrice = query.file === 'origin'
  if (lines.length > 20001 || lines[0] !== (isPrice ? originalHeader : factors)) return invalid
  if (lines.length <= 1) return { ok: false, issue: 'empty' }
  const later = shanghaiStamp(receivedAt).slice(0, 10)
  const cutoff = shanghaiStamp(requestedAt).slice(0, 10)
  let last = ''
  let order = 0
  const info: FileCheck = {
    source: 'moneytree',
    symbol: query.symbol,
    requestedAt,
    receivedAt,
    checkedAt: 0,
    rows: lines.length - 1,
    earlier: 0,
    today: 0,
    rejected: 0,
    sample: null,
  }
  const raw: OriginDay[] = []
  const adj: FactorDay[] = []
  function reject(i: number, date: string, issue: NonNullable<FileCheck['sample']>['issue']) {
    info.rejected++
    info.sample ??= { line: i + 1, date, issue }
  }
  // Give the main process regular turns for cancellation and other windows.
  for (let i = 1; i < lines.length; i++) {
    if (i % 256 === 0) await new Promise<void>(resolve => setImmediate(resolve))
    if (signal.aborted) return { ok: false, issue: 'cancelled' }
    const line = lines[i]
    if (!line || line.length > 512 || /[^0-9A-Z.,+-]/.test(line)) return invalid
    const cols = line.split(',')
    if (
      cols.length !== (isPrice ? 11 : 3) ||
      cols[0] !== query.symbol ||
      !/^\d{8}$/.test(cols[1]) ||
      cols.some(v => v.length > 32)
    )
      return invalid
    const id = cols[1]
    const date = id.slice(0, 4) + '-' + id.slice(4, 6) + '-' + id.slice(6)
    const ms = Date.parse(date)
    if (
      date < '1990-12-01' ||
      date > later ||
      !Number.isFinite(ms) ||
      new Date(ms).toISOString().slice(0, 10) !== date
    )
      return invalid
    if (last) {
      const delta = date > last ? 1 : -1
      if (date === last || (order && order !== delta)) return invalid
      order = delta
    }
    last = date
    if (date >= cutoff) {
      info.today++
      continue
    }
    if (date >= '2025-01-01' && (!publishedQuoteYear(date) || quoteSession(date) !== true)) {
      reject(i, date, 'session')
      continue
    }
    const day = isPrice ? originCandle(cols, date) : null
    if (isPrice ? !day : !effective(cols[2])) {
      reject(i, date, isPrice ? 'price' : 'factor')
      continue
    }
    if (date < '2025-01-01') {
      info.earlier++
      continue
    }
    if (day)
      raw.push({
        ...day,
        shares: optionalQuantity(cols[9], 2),
        amountFen: optionalQuantity(cols[10], 5),
      })
    else adj.push({ date, factor: cols[2] })
  }
  if (!raw.length && !adj.length) return { ok: false, issue: 'empty' }
  if (order === 1) {
    raw.reverse()
    adj.reverse()
  }
  info.checkedAt = timing.clock()
  if (
    !Number.isSafeInteger(info.checkedAt) ||
    info.checkedAt < receivedAt ||
    info.checkedAt >= dayClockLimit
  )
    return clockIssue
  return {
    ok: true,
    history: isPrice ? { ...info, file: 'origin', days: raw } : { ...info, file: 'factor', days: adj },
  }
}
