import { describe, it, expect } from 'vitest'
import { readQuote } from '../../apps/desktop/main/quotes'
import { acceptPage, type Board } from '../../apps/desktop/renderer/quotes/watchDesk'
import {
  compareRefresh,
  observedOn,
  refreshFields,
} from '../../apps/desktop/renderer/quotes/watchRefresh'
import type { OnlineBar } from '@stock/contracts'

const symbol = '600321.SH'
const dates = ['2026-12-31', '2026-12-30', '2026-12-29', '2026-12-28', '2026-12-25', '2026-12-24']
const time = Date.parse('2026-12-31T23:59:59.500+08:00')
const fixed = { open: 11, high: 12, low: 9, last: 11.03, volume: 1200, amount: 1324000, turnover: 0.3 }
function one(when = time, days = dates, mods: Record<string, number | null> = {}, stale = false) {
  const reply = readQuote(
    {
      ok: true,
      endpoint: 'quote',
      symbol,
      stale,
      data: days.map(date => ({ date, ...fixed, ...mods })),
    },
    symbol,
    when + 30,
    { requestedAt: when, clock: () => when + 50 },
  )
  if (!reply.ok) throw Error(reply.issue)
  return reply
}
function get(reply: ReturnType<typeof one>, prior?: Board) {
  const accepted = acceptPage([symbol], reply, prior)
  if (!accepted.accepted) throw Error(accepted.reason)
  return accepted.value
}
function single(mods: Record<string, number | null>, first: Record<string, number | null> = {}) {
  const before = get(one(time, [dates[0]], first))
  const after = get(one(time + 600, [dates[0]], mods), before)
  return after.refresh!.rows[0].shared[0]
}
describe('two consecutive accepted favorites pages', () => {
  it('compares every nonempty subset of six trading days independently, including window shifts and gaps', () => {
    const masks = Array.from({ length: 63 }, (_, i) => dates.filter((_, j) => (i + 1) & (1 << j)))
    const left = masks.map(set => get(one(time, set)))
    const right = masks.map(set => one(time + 600, set))
    let aligned = 0
    let rejected = 0
    let disjoint = 0
    for (const [i, a] of masks.entries())
      for (const [j, b] of masks.entries()) {
        const decision = acceptPage([symbol], right[j], left[i])
        if (a[0] > b[0]) {
          if (decision.accepted) throw Error('date reversal')
          rejected++
          continue
        }
        if (!decision.accepted) throw Error(decision.reason)
        const row = decision.value.refresh!.rows[0]
        const both = dates.filter(d => a.includes(d) && b.includes(d))
        const old = dates.filter(d => a.includes(d) && !b.includes(d))
        const added = dates.filter(d => !a.includes(d) && b.includes(d))
        if (!both.length) disjoint++
        if (
          row.shared.map(d => d.date).join() !== both.join() ||
          row.onlyOlder.join() !== old.join() ||
          row.onlyNewer.join() !== added.join() ||
          row.totals.identical !== both.length ||
          row.totals.incomplete ||
          row.totals.changed ||
          row.older?.last !== a[0] ||
          row.newer?.first !== b[b.length - 1] ||
          row.older.count !== a.length ||
          row.newer.count !== b.length
        )
          throw Error('disagrees on ' + [i, j])
        aligned++
      }
    expect({ aligned, rejected, disjoint }).toEqual({ aligned: 2667, rejected: 1302, disjoint: 301 })
  })
  it.each([
    ['open', 11.01],
    ['high', 13.05],
    ['low', 8.96],
    ['last', 11.04],
    ['volume', 1201],
    ['amount', 1324000.00000001],
    ['turnover', 0.30000001],
  ] as const)('tracks %s even when rounded previews would be the same', (key, value) => {
    const result = single({ [key]: value })
    expect(result.state).toBe('changed')
    expect(result.fields.filter(x => x.state === 'different')).toEqual([
      { field: key === 'volume' ? 'lots' : key, older: fixed[key], newer: value, state: 'different' },
    ])
    expect(result.fields.map(x => x.field)).toEqual(refreshFields)
  })
  it.each(['volume', 'turnover', 'amount'])('distinguishes missing and zero for %s', key => {
    const field = key === 'volume' ? 'lots' : key
    for (const [old, value, state] of [
      [null, null, 'unreported'],
      [null, 0, 'supplied'],
      [0, null, 'removed'],
      [0, 0, 'equal'],
      [1, 0, 'different'],
    ] as const) {
      const result = single({ [key]: value }, { [key]: old })
      expect(result.fields.find(x => x.field === field)).toEqual({
        field,
        older: old,
        newer: value,
        state,
      })
      expect(result.missing).toBe(state === 'unreported' ? 1 : 0)
      expect(result.state).toBe(
        state === 'equal' ? 'identical' : state === 'unreported' ? 'incomplete' : 'changed',
      )
    }
  })
  it('retains a mixed day with both changes and unknowns and keeps the two dates of observation', () => {
    const zero = get(one(time, dates, { amount: 0, volume: null }, true))
    const second = get(one(time + 600, dates, { amount: 0, volume: null, turnover: 0 }), zero)
    const info = second.refresh!
    expect(info.rows[0].totals).toEqual({ changed: 6, incomplete: 0, identical: 0 })
    expect(info.rows[0].shared[0]).toMatchObject({ missing: 1, changes: 1 })
    expect(info.rows[0].older?.stale).toBe(true)
    expect(info.rows[0].newer?.stale).toBe(false)
    expect(observedOn(dates[0], info.older)).toBe('查询当天')
    expect(observedOn(dates[0], info.newer)).toBe('历史日')
    expect(observedOn(dates[0], get(one(time + 490), zero).refresh!.newer)).toBe('查询跨日')
    expect(observedOn('2027-01-05', info.older)).toBe('日期待核')
    const trial = one(time + 700)
    trial.quote.bars[2].last = 11.04
    const third = get(trial)
    const changes = compareRefresh(get(one()).page, third.page).rows[0]
    expect(changes.totals).toEqual({ changed: 1, incomplete: 0, identical: 5 })
    expect(changes.shared[2].date).toBe(dates[2])
  })
  it('does not trust the order of a different page, time reversal or mismatched instrument', () => {
    const a = get(one()).page
    const b = get(one(time + 100)).page
    expect(() => compareRefresh(b, a)).toThrow()
    expect(() => compareRefresh(a, { ...b, rows: [] })).toThrow()
    b.rows[0].symbol = '000001.SZ'
    expect(() => compareRefresh(a, b)).toThrow()
    b.rows[0].symbol = symbol
    b.rows[0].quote!.symbol = '000001.SZ'
    expect(() => compareRefresh(a, b)).toThrow()
  })
  it('does not keep mutable source references or prices on dates available only once', () => {
    const old = get(one(time, [dates[0], dates[2]], { last: 11.11 })).page
    const now = get(one(time + 600, [dates[0], dates[1]], { last: 11.12 })).page
    const first = old.rows[0].quote!.bars as OnlineBar[]
    first[1].last = 11.77
    const view = compareRefresh(old, now)
    const snapshot = JSON.stringify(view)
    expect(snapshot).not.toContain('11.77')
    first[0].last = 11.33
    now.rows[0].quote!.stale = true
    expect(JSON.stringify(view)).toBe(snapshot)
  })
})
