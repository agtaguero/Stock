// Only the manual, single-equity history screen uses the extended calendar.
// Do not expand the eligibility of simulation inputs or user file formats here.
import { aShareSymbol, quoteSession, type ReferenceHistory, type QuoteFailure } from './online'

export type LongBasis = 'none' | 'forward'
export type LongQuery = { symbol: string; adjust: LongBasis }
export interface LongHistory extends Omit<ReferenceHistory, 'basis'> {
  kind: 'long'
  basis: 'unadjusted-per-request' | 'ratio-forward-per-request'
  basisEcho: boolean
}
export type LongReply = { ok: true; history: LongHistory; retryAt?: number } | QuoteFailure

// Shanghai and Shenzhen notices are linked in docs/evidence/p19/long-history.md.
const closures: Record<string, string> = {
  '2022': '0101-0103 0131-0206 0403-0405 0430-0504 0603-0605 0910-0912 1001-1007',
  '2023': '0101-0102 0121-0127 0405 0429-0503 0622-0624 0929-1006',
  '2024': '0101 0209-0217 0404-0406 0501-0505 0610 0915-0917 1001-1007',
}

export function longSession(date: string): boolean | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
  const time = Date.parse(date)
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== date) return false
  const existing = quoteSession(date)
  if (existing !== null) return existing
  const ranges = closures[date.slice(0, 4)]
  if (!ranges) return null
  const stamp = date.slice(5, 7) + date.slice(8, 10)
  return !ranges.split(' ').some(r => {
    const [start, end = start] = r.split('-')
    return stamp >= start && stamp <= end
  })
}

export interface PairQuery {
  symbol: string
  start: string
  end: string
}

// A pair can only narrow a manual check to two consecutive *scheduled* sessions.
// Do not accept an arbitrary date range from another window or the renderer.
export function isSessionPair(input: unknown, before: string): input is PairQuery {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).length !== 3 ||
    !['symbol', 'start', 'end'].every(k => Object.hasOwn(input, k))
  )
    return false
  const { symbol, start, end } = input as Partial<PairQuery>
  if (
    typeof symbol !== 'string' ||
    aShareSymbol(symbol) !== symbol ||
    typeof start !== 'string' ||
    typeof end !== 'string' ||
    start >= end ||
    end >= before ||
    longSession(start) !== true ||
    longSession(end) !== true
  )
    return false
  const stop = Date.parse(end)
  for (let t = Date.parse(start) + 86400000; t < stop; t += 86400000)
    if (longSession(new Date(t).toISOString().slice(0, 10)) !== false) return false
  return true
}
