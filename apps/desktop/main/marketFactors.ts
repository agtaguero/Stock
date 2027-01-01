import {
  aShareSymbol,
  cumulativeFactor,
  tableDate,
  type SessionFactorReply,
  type SessionFactorTable,
} from '@stock/contracts'
import { factorHeader } from './dayReference'

const invalid = { ok: false, issue: 'format' } as const
const timeError = { ok: false, issue: 'clock' } as const
const limit = Date.UTC(10000, 0, 1) - 8 * 3600_000

export async function readMarketFactors(
  data: unknown,
  date: string,
  receivedAt: number,
  timing: { requestedAt: number; clock: () => number },
  signal: AbortSignal,
): Promise<SessionFactorReply> {
  const { requestedAt } = timing
  if (
    !tableDate(date, requestedAt) ||
    !Number.isSafeInteger(receivedAt) ||
    receivedAt < requestedAt ||
    receivedAt >= limit
  )
    return timeError
  if (typeof data !== 'string' || data.length > 2 * 1024 * 1024) return invalid
  const rows = data.replace(/^\uFEFF/, '').split(/\r?\n/, 20003)
  if (rows.at(-1) === '') rows.pop()
  if (rows.length > 20001 || rows[0] !== factorHeader) return invalid
  const expected = date.replaceAll('-', '')
  const seen = new Set<string>()
  const entries: SessionFactorTable['entries'] = []
  let outside = 0,
    badFactor = 0
  for (let i = 1; i < rows.length; i++) {
    if (i % 256 === 0) await new Promise<void>(done => setTimeout(done, 0))
    if (signal.aborted) return { ok: false, issue: 'cancelled' }
    const row = rows[i]
    if (!row || row.length > 64 || /[^0-9A-Z.,+-]/.test(row)) return invalid
    const cols = row.split(',')
    const [symbol, day, factor] = cols
    if (
      cols.length !== 3 ||
      !/^\d{6}\.(?:BJ|SZ|SH)$/.test(symbol) ||
      day !== expected ||
      seen.has(symbol) ||
      factor.length > 32
    )
      return invalid
    seen.add(symbol)
    if (aShareSymbol(symbol) !== symbol) outside++
    else if (!cumulativeFactor(factor)) badFactor++
    else entries.push({ symbol, factor })
  }
  if (signal.aborted) return { ok: false, issue: 'cancelled' }
  const checkedAt = timing.clock()
  if (!Number.isSafeInteger(checkedAt) || checkedAt < receivedAt || checkedAt >= limit) return timeError
  if (!entries.length) return { ok: false, issue: 'empty' }
  return {
    ok: true,
    table: {
      source: 'moneytree',
      date,
      requestedAt,
      receivedAt,
      checkedAt,
      total: rows.length - 1,
      outside,
      badFactor,
      entries,
    },
  }
}
