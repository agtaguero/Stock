import { aShareSymbol, tableDate, type SessionStock, type SessionReply } from '@stock/contracts'
import { originCandle, originalHeader } from './dayReference'

const invalid = { ok: false, issue: 'format' } as const
const clockError = { ok: false, issue: 'clock' } as const
const limit = Date.UTC(10000, 0, 1) - 8 * 3600_000

// Prices are in fen. This file reports lots and thousands of yuan, both
// excluding after-hours trades. Never round away an incompatible unit.
function scale(raw: string, places: number) {
  const m = /^(\d{1,16})(?:\.(\d{1,12}))?$/.exec(raw)
  if (!m) return null
  const tail = m[2] ?? ''
  if (/[1-9]/.test(tail.slice(places))) return null
  const result = Number(m[1] + tail.slice(0, places).padEnd(places, '0'))
  return Number.isSafeInteger(result) ? result : null
}

function wrongDirection(reported: string, difference: number) {
  if (!reported) return false
  if (!/^[+-]?\d{1,10}(?:\.\d{1,12})?$/.test(reported)) return true
  // An upstream percentage can round to zero. Do not infer a direction from it.
  const sign = Math.sign(Number(reported))
  return sign !== 0 && sign !== Math.sign(difference)
}

export async function readMarketTable(
  data: unknown,
  date: string,
  receivedAt: number,
  timing: { requestedAt: number; clock: () => number },
  signal: AbortSignal,
): Promise<SessionReply> {
  const { requestedAt } = timing
  if (
    !tableDate(date, requestedAt) ||
    !Number.isSafeInteger(receivedAt) ||
    receivedAt < requestedAt ||
    receivedAt >= limit
  )
    return clockError
  if (typeof data !== 'string' || data.length > 4 * 1024 * 1024) return invalid
  const lines = data.replace(/^\uFEFF/, '').split(/\r?\n/, 20003)
  if (lines.at(-1) === '') lines.pop()
  if (lines.length > 20001 || lines[0] !== originalHeader) return invalid
  const expected = date.replaceAll('-', '')
  const used = new Set<string>()
  const entries: SessionStock[] = []
  let outside = 0,
    badPrice = 0,
    badActivity = 0
  for (let i = 1; i < lines.length; i++) {
    if (!(i % 256)) await new Promise<void>(done => setTimeout(done, 0))
    if (signal.aborted) return { ok: false, issue: 'cancelled' }
    const line = lines[i]
    if (!line || line.length > 512 || /[^0-9A-Z.,+-]/.test(line)) return invalid
    const cols = line.split(',')
    const symbol = cols[0]
    if (
      cols.length !== 11 ||
      cols.some(c => c.length > 32) ||
      !/^\d{6}\.(?:SH|SZ|BJ)$/.test(symbol) ||
      cols[1] !== expected ||
      used.has(symbol)
    )
      return invalid
    used.add(symbol)
    if (aShareSymbol(symbol) !== symbol) {
      outside++
      continue
    }
    const bar = originCandle(cols, date)
    if (!bar || [bar.open, bar.high, bar.low, bar.close, bar.prior ?? 0].some(v => v % 100 !== 0)) {
      badPrice++
      continue
    }
    if (
      bar.prior !== null &&
      (wrongDirection(cols[7], bar.close - bar.prior) || wrongDirection(cols[8], bar.close - bar.prior))
    )
      return invalid
    const shares = scale(cols[9], 2),
      amountFen = scale(cols[10], 5)
    if ((cols[9] && shares === null) || (cols[10] && amountFen === null)) {
      badActivity++
      continue
    }
    entries.push({
      symbol,
      openFen: bar.open / 100,
      highFen: bar.high / 100,
      lowFen: bar.low / 100,
      closeFen: bar.close / 100,
      priorFen: bar.prior === null ? null : bar.prior / 100,
      shares,
      amountFen,
    })
  }
  if (signal.aborted) return { ok: false, issue: 'cancelled' }
  const checkedAt = timing.clock()
  if (!Number.isSafeInteger(checkedAt) || checkedAt < receivedAt || checkedAt >= limit) return clockError
  if (!entries.length) return { ok: false, issue: 'empty' }
  return {
    ok: true,
    table: {
      source: 'moneytree',
      date,
      requestedAt,
      receivedAt,
      checkedAt,
      total: lines.length - 1,
      outside,
      badPrice,
      badActivity,
      entries,
    },
  }
}
