// One immutable response, no cache lookup. The request's Shanghai day remains excluded
// even after the device clock or the response crosses midnight.
import {
  aShareSymbol,
  quoteSession,
  shanghaiStamp,
  type OnlineBar,
  type QuoteGroup,
} from '@stock/contracts'
import { adjacent } from './calendar'
export type DayState = 'up' | 'down' | 'flat' | 'missing' | 'noBase'
export type GroupCell = { symbol: string; bar: OnlineBar | null; base: number | null; state: DayState }
export type GroupDay = {
  date: string
  prior: string | null
  cells: GroupCell[]
  counts: Record<DayState, number>
}
export type Strip = {
  before: string
  days: GroupDay[]
  outside: number
  unknown: number
  older: number
  expected: string | null
  common: number
  comparable: number
}

export function groupDays(snapshot: QuoteGroup): Strip {
  if (snapshot.rows.length < 2) throw Error('请重新核对这次合查')
  return pageDays(snapshot)
}

// The home page may contain just one code. Do not lower identity requirements
// for any multi-code reply, even if only one of its rows was returned.
export function pageDays(snapshot: QuoteGroup): Strip {
  const { checkedAt, receivedAt, requestedAt, rows } = snapshot
  if (
    rows.length < 1 ||
    rows.length > 5 ||
    !rows.some(r => r.quote) ||
    new Set(rows.map(r => r.symbol)).size !== rows.length ||
    ![checkedAt, receivedAt, requestedAt].every(Number.isSafeInteger) ||
    requestedAt > receivedAt ||
    receivedAt > checkedAt
  )
    throw Error('请重新核对这次合查')
  const before = shanghaiStamp(requestedAt).slice(0, 10)
  let outside = 0,
    unknown = 0,
    older = 0
  const dates = new Set<string>()
  const accepted = rows.map(({ symbol, quote }) => {
    const points = new Map<string, OnlineBar>()
    if (aShareSymbol(symbol) !== symbol) throw Error('合查代码不符')
    if (!quote) return points
    const { evidence, bars } = quote
    if (
      symbol !== quote.symbol ||
      quote.receivedAt !== receivedAt ||
      evidence.requestedAt !== requestedAt ||
      evidence.checkedAt !== checkedAt ||
      (rows.length === 1
        ? evidence.groupSize !== undefined ||
          !['market-and-code', 'code-only', 'request-only'].includes(evidence.identity)
        : evidence.groupSize !== rows.length || evidence.identity !== 'market-and-code') ||
      evidence.scope !== 'personal-display' ||
      evidence.source !== 'ashareapi/quote' ||
      evidence.basis !== 'unadjusted-per-guide' ||
      bars.length < 1 ||
      bars.length > 30
    )
      throw Error('不能混合不同查询的记录')
    for (const [i, bar] of bars.entries()) {
      const { date, last } = bar
      if (
        !/^\d{4}-\d\d-\d\d$/.test(date) ||
        new Date(date).toISOString().slice(0, 10) !== date ||
        (i > 0 && date >= bars[i - 1].date) ||
        !Number.isSafeInteger(Math.round(last * 100)) ||
        Math.round(last * 100) / 100 !== last ||
        last <= 0
      )
        throw Error('行情日期或精度不符')
      if (date >= before) {
        outside++
        continue
      }
      if (quoteSession(date) !== true) {
        unknown++
        continue
      }
      dates.add(date)
      points.set(date, bar)
    }
    return points
  })
  const all = Array.from(dates).sort()
  const days: GroupDay[] = []
  // Include planned days without a single record. Bound the work even if the
  // oldest and newest available dates are years apart.
  let next: string | null = all.at(-1) ?? null
  for (; next && next >= all[0] && days.length < 30;) {
    const date: string = next
    const prior = adjacent(date, -1)
    const counts: Record<DayState, number> = { up: 0, flat: 0, down: 0, missing: 0, noBase: 0 }
    const cells = accepted.map((values, i): GroupCell => {
      const bar = values.get(date) ?? null
      const base = prior === null ? null : (values.get(prior)?.last ?? null)
      const state: DayState = !bar
        ? 'missing'
        : base === null
          ? 'noBase'
          : bar.last > base
            ? 'up'
            : bar.last < base
              ? 'down'
              : 'flat'
      counts[state]++
      return { symbol: rows[i].symbol, bar, base, state }
    })
    days.push({ date, prior, cells, counts })
    next = prior
  }
  days.reverse()
  if (days.length)
    for (const available of accepted) for (const day of available.keys()) if (day < days[0].date) older++
  const common = days.filter(d => !d.counts.missing).length
  const comparable = days.filter(d => !d.counts.missing && !d.counts.noBase).length
  return { before, days, outside, unknown, older, expected: adjacent(before, -1), common, comparable }
}
