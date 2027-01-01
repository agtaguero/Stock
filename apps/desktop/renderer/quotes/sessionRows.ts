import {
  shanghaiStamp,
  tableDate,
  type OnlineQuote,
  type SessionStock,
  type SessionTable,
  type Exchange,
} from '@stock/contracts'
import { indexNames, type Directories } from './directory'

export type Order = 'code' | 'gains' | 'declines' | 'amount'
export type Venue = 'all' | Exchange | 'pinned'
export type Row = { entry: SessionStock; name: string; key: string; pinned: boolean }

// Only offer a known, past trading date. The user can check an older date
// without making a request for today or probing when a file first appeared.
export function previousTableDate(now: number) {
  if (!Number.isSafeInteger(now) || now <= 0 || now >= Date.UTC(10000, 0, 1) - 8 * 3600_000) return ''
  const start = Date.parse(shanghaiStamp(now).slice(0, 10))
  for (let n = 1; n <= 31; n++) {
    const day = new Date(start - n * 86400000).toISOString().slice(0, 10)
    if (tableDate(day, now)) return day
  }
  return ''
}
export function tableRows(t: SessionTable, dirs: Directories, pins: string[]) {
  const local = new Map(indexNames(dirs).map(e => [e.entry.symbol, e]))
  const marked = new Set(pins)
  return t.entries.map(entry => {
    const v = local.get(entry.symbol)
    return { entry, pinned: marked.has(entry.symbol), key: v?.name ?? '', name: v?.entry.name ?? '' }
  })
}
export function rowDirection(s: SessionStock) {
  if (s.priorFen === null) return 'unknown'
  return s.closeFen > s.priorFen ? 'up' : s.closeFen < s.priorFen ? 'down' : 'flat'
}
export function rowCounts(rows: Row[]) {
  const counts = { up: 0, down: 0, flat: 0, unknown: 0 }
  for (const { entry } of rows) counts[rowDirection(entry)]++
  return counts
}
export function safePercent(s: SessionStock) {
  if (s.priorFen === null) return '待核'
  const d = s.closeFen - s.priorFen
  if (!d) return '0.00%'
  const sign = d > 0 ? '+' : '−'
  // Bounds in the file parser keep both integer products below 2^53.
  const units = Math.floor((Math.abs(d) * 20000 + s.priorFen) / (2 * s.priorFen))
  if (units === 0) return (d > 0 ? '涨' : '跌') + '不足 0.01%'
  return sign + Math.floor(units / 100) + '.' + String(units % 100).padStart(2, '0') + '%'
}
export function selectRows(rows: Row[], market: Venue, needle: string, order: Order) {
  const q = needle.normalize('NFKC').trim().replace(/\s+/gu, '').toUpperCase()
  const code = /^(?:(SH|SZ))?(\d{1,6})(?:\.(SH|SZ))?$/.exec(q)
  if (code?.[1] && code[3]) return []
  const venue = code?.[1] ?? code?.[3]
  const filtered = rows.filter(({ entry: s, pinned, key }) => {
    if (market === 'pinned' && !pinned) return false
    if ((market === 'SH' || market === 'SZ') && !s.symbol.endsWith(market)) return false
    if (code) return (!venue || s.symbol.endsWith(venue)) && s.symbol.startsWith(code[2])
    return !q || key.includes(q)
  })
  return filtered.sort(({ entry: a }, { entry: b }) => {
    const fallback = a.symbol === b.symbol ? 0 : a.symbol < b.symbol ? -1 : 1
    if (order === 'code') return fallback
    if (order === 'amount') {
      if (a.amountFen === null || b.amountFen === null)
        return a.amountFen === b.amountFen ? fallback : a.amountFen === null ? 1 : -1
      return b.amountFen - a.amountFen || fallback
    }
    if (a.priorFen === null || b.priorFen === null)
      return a.priorFen === b.priorFen ? fallback : a.priorFen === null ? 1 : -1
    // Compare unrounded ratios. Products of maximum legal prices can exceed
    // Number.MAX_SAFE_INTEGER. Ties must still be ordered by symbol.
    const difference = BigInt(a.closeFen) * BigInt(b.priorFen) - BigInt(b.closeFen) * BigInt(a.priorFen)
    if (!difference) return fallback
    const ascending = difference < 0n ? -1 : 1
    return order === 'gains' ? -ascending : ascending
  })
}
function verified(value: number | null, x: number | null) {
  if (value === null || x === null) return '缺项'
  const exact = Math.round(x * 100)
  if (!Number.isSafeInteger(exact) || exact / 100 !== x) return '精度不同'
  return exact === value ? '相同' : '不同'
}
export function compareDay(s: SessionStock, day: string, q?: OnlineQuote) {
  if (!q || q.symbol !== s.symbol || q.evidence.source !== 'ashareapi/quote') return null
  const days = q.bars.filter(d => d.date === day)
  if (days.length !== 1) return null
  const [{ open, high, low, last, lots, amount }] = days
  return [
    verified(s.openFen, open),
    verified(s.highFen, high),
    verified(s.lowFen, low),
    verified(s.closeFen, last),
    verified(s.shares, lots),
    verified(s.amountFen, amount),
  ]
}
