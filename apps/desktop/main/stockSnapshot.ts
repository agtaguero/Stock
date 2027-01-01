import { aShareSymbol, quoteSession, shanghaiStamp, type SnapshotReply } from '@stock/contracts'
import { record, hundredths, type RecordFields } from './wmshare'

const ceiling = Date.UTC(10000, 0, 1) - 8 * 3600_000

function same(data: RecordFields, symbol: string, date: string) {
  if (data.market != null && data.market !== 'cn') return false
  if ([data.symbol, data.sym, data.code].some(v => v != null && aShareSymbol(v) !== symbol)) return false
  if ([data.kline_date, data.date, data.trading_day].some(v => v != null && v !== date)) return false
  return ![
    'adjust',
    'adjustment',
    'adjustflag',
    'adj',
    'fq',
    'period',
    'currency',
    'exchange',
    'symbols',
  ].some(key => Object.hasOwn(data, key))
}

export function readSnapshot(
  data: unknown,
  symbol: string,
  receivedAt: number,
  { requestedAt, clock }: { requestedAt: number; clock: () => number },
): SnapshotReply {
  const bad = { ok: false, issue: 'format' } as const
  const time = { ok: false, issue: 'clock' } as const
  if (typeof symbol !== 'string' || aShareSymbol(symbol) !== symbol)
    return { ok: false, issue: 'symbol' }
  if (
    !Number.isSafeInteger(requestedAt) ||
    requestedAt <= 0 ||
    !Number.isSafeInteger(receivedAt) ||
    receivedAt >= ceiling ||
    receivedAt < requestedAt
  )
    return time
  if (!record(data)) return bad
  if (data.success === false || data.error) return { ok: false, issue: 'upstream' }
  if (data.success !== true || !record(data.data) || !Object.hasOwn(data.data, 'result')) return bad
  const summary = data.data.result
  if (summary === null || (Array.isArray(summary) && summary.length === 0))
    return { ok: false, issue: 'empty' }
  if (!record(summary)) return bad
  // This contract returns a six-digit echo, never a concatenated market list.
  if (summary.symbol !== symbol.slice(0, 6)) return bad
  const date = summary.kline_date
  if (
    typeof date !== 'string' ||
    date.length !== 10 ||
    !/^\d{4}-\d\d-\d\d$/.test(date) ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date ||
    date < '1990-12-01' ||
    date > shanghaiStamp(requestedAt).slice(0, 10) ||
    quoteSession(date) === false ||
    ![data, data.data, summary].every(row => same(row, symbol, date))
  )
    return bad
  const label = summary.kline_sas
  if (label != null && (typeof label !== 'string' || label.length > 128)) return bad
  const special = summary.is_st ?? null
  const suspended = summary.is_suspend ?? null
  if (
    (special !== null && typeof special !== 'boolean') ||
    (suspended !== null && typeof suspended !== 'boolean')
  )
    return bad
  const closeFen = hundredths(summary.close, 1e6)
  const shares = hundredths(summary.volume, 1e8)
  const amountFen = hundredths(summary.amount, 1e11)
  if (
    (summary.volume != null && shares === null) ||
    (summary.amount != null && amountFen === null) ||
    (summary.close != null && !closeFen) ||
    (!closeFen && suspended !== true)
  )
    return bad
  const checkedAt = clock()
  if (!Number.isSafeInteger(checkedAt) || checkedAt < receivedAt || checkedAt >= ceiling) return time
  return {
    ok: true,
    snapshot: {
      source: 'wmshare/snapshot',
      symbol,
      date,
      sampledLabel: typeof label === 'string' && !!label.trim(),
      special,
      suspended,
      closeFen,
      shares,
      amountFen,
      requestedAt,
      receivedAt,
      checkedAt,
    },
  }
}
