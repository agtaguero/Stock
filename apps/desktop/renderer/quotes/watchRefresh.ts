import { shanghaiStamp, type OnlineBar, type OnlineQuote, type QuoteGroup } from '@stock/contracts'

export const refreshFields = ['open', 'high', 'low', 'last', 'lots', 'amount', 'turnover'] as const
export type RefreshField = (typeof refreshFields)[number]
type CellState = 'equal' | 'unreported' | 'different' | 'supplied' | 'removed'
export type FieldPair = {
  field: RefreshField
  older: number | null
  newer: number | null
  state: CellState
}
type SharedState = 'changed' | 'incomplete' | 'identical'
export type PairedDay = {
  date: string
  state: SharedState
  fields: FieldPair[]
  missing: number
  changes: number
}
type Timing = {
  requestedAt: number
  receivedAt: number
  checkedAt: number
  day: string
  crossed: boolean
}
type Range = {
  first: string
  last: string
  count: number
  stale: boolean
  degraded: boolean
  identity: OnlineQuote['evidence']['identity']
}
type Availability = 'both' | 'onlyOlder' | 'onlyNewer' | 'neither'
export interface RefreshRow {
  symbol: string
  availability: Availability
  older: Range | null
  newer: Range | null
  onlyOlder: string[]
  onlyNewer: string[]
  shared: PairedDay[]
  totals: Record<SharedState, number>
}
export interface RefreshView {
  older: Timing
  newer: Timing
  rows: RefreshRow[]
}

function timing(group: QuoteGroup): Timing {
  const { requestedAt, receivedAt, checkedAt } = group
  const day = shanghaiStamp(requestedAt).slice(0, 10)
  return {
    requestedAt,
    receivedAt,
    checkedAt,
    day,
    crossed: shanghaiStamp(checkedAt).slice(0, 10) !== day,
  }
}

function range(q: OnlineQuote | null): Range | null {
  if (!q) return null
  const { bars, stale, degraded, evidence } = q
  return {
    first: bars[bars.length - 1].date,
    last: bars[0].date,
    count: bars.length,
    stale,
    degraded,
    identity: evidence.identity,
  }
}

function pair(a: OnlineBar, b: OnlineBar): PairedDay {
  let missing = 0
  let changes = 0
  const fields = refreshFields.map((field): FieldPair => {
    const older = a[field]
    const newer = b[field]
    if (older === null && newer === null) {
      missing++
      return { field, older, newer, state: 'unreported' }
    }
    if (older === newer) return { field, older, newer, state: 'equal' }
    changes++
    const state = older === null ? 'supplied' : newer === null ? 'removed' : 'different'
    return { field, older, newer, state }
  })
  return {
    date: a.date,
    fields,
    missing,
    changes,
    state: changes ? 'changed' : missing ? 'incomplete' : 'identical',
  }
}

function compareRows(symbol: string, older: OnlineQuote | null, newer: OnlineQuote | null): RefreshRow {
  const out: RefreshRow = {
    symbol,
    availability: older ? (newer ? 'both' : 'onlyOlder') : newer ? 'onlyNewer' : 'neither',
    older: range(older),
    newer: range(newer),
    onlyOlder: [],
    onlyNewer: [],
    shared: [],
    totals: { changed: 0, incomplete: 0, identical: 0 },
  }
  // An omitted instrument has no pair. Do not carry prices across this gap.
  if (!older || !newer) return out
  const after = new Map(newer.bars.map(b => [b.date, b]))
  for (const a of older.bars) {
    const b = after.get(a.date)
    if (!b) {
      out.onlyOlder.push(a.date)
      continue
    }
    after.delete(a.date)
    const day = pair(a, b)
    out.shared.push(day)
    out.totals[day.state]++
  }
  out.onlyNewer = Array.from(after.keys())
  return out
}

// Called only after acceptPage has checked both responses. Keep no earlier Board,
// source envelopes or unpaired prices. Both series arrive newest first.
export function compareRefresh(older: QuoteGroup, newer: QuoteGroup): RefreshView {
  if (older.rows.length !== newer.rows.length || newer.requestedAt < older.checkedAt)
    throw Error('Expected accepted consecutive pages')
  const rows = newer.rows.map(({ symbol, quote }, i) => {
    const prev = older.rows[i]
    if (
      prev.symbol !== symbol ||
      (quote && quote.symbol !== symbol) ||
      (prev.quote && prev.quote.symbol !== symbol)
    )
      throw Error('Expected the same accepted symbols in order')
    return compareRows(symbol, prev.quote, quote)
  })
  return { older: timing(older), newer: timing(newer), rows }
}

export function observedOn(date: string, moment: Timing) {
  if (moment.crossed) return '查询跨日'
  return date === moment.day ? '查询当天' : date < moment.day ? '历史日' : '日期待核'
}
