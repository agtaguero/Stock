import { quoteSession, shanghaiStamp, type QuoteFailure } from './online'

const clockLimit = Date.UTC(10000, 0, 1) - 8 * 3600_000
export function tableDate(input: unknown, now: number): input is string {
  if (
    !Number.isSafeInteger(now) ||
    now <= 0 ||
    now >= clockLimit ||
    typeof input !== 'string' ||
    input.length !== 10 ||
    !/^\d{4}-\d\d-\d\d$/.test(input)
  )
    return false
  const ms = Date.parse(input)
  return (
    Number.isFinite(ms) &&
    new Date(ms).toISOString().slice(0, 10) === input &&
    input < shanghaiStamp(now).slice(0, 10) &&
    quoteSession(input) === true
  )
}

export type SessionStock = {
  symbol: string
  openFen: number
  highFen: number
  lowFen: number
  closeFen: number
  priorFen: number | null
  shares: number | null
  amountFen: number | null
}

export type SessionTable = {
  source: 'moneytree'
  date: string
  requestedAt: number
  receivedAt: number
  checkedAt: number
  total: number
  outside: number
  badPrice: number
  badActivity: number
  entries: SessionStock[]
}
export type SessionReply = { ok: true; table: SessionTable; retryAt?: number } | QuoteFailure

// Both the stock history and the dated file publish cumulative decimal factors.
// Keep their text form until comparison, including the original trailing zeroes.
export function cumulativeFactor(value: unknown): value is string {
  return typeof value === 'string' && /^\d{1,10}(?:\.\d{1,12})?$/.test(value) && /[1-9]/.test(value)
}

export type SessionFactorTable = Pick<
  SessionTable,
  'source' | 'date' | 'requestedAt' | 'receivedAt' | 'checkedAt' | 'total' | 'outside'
> & {
  badFactor: number
  entries: { symbol: string; factor: string }[]
}
export type SessionFactorReply = { ok: true; table: SessionFactorTable; retryAt?: number } | QuoteFailure
