import type { Entry } from './cohortInput'
import {
  activation,
  compare,
  oneDay,
  type Principal,
  type Trace,
  type Selection,
  type Wait,
  waits,
} from './cohortLedger'

export type Single = 'phone' | 'email'
export type Delay = Exclude<Wait, 0>
export type Cells = readonly [Trace, Trace, Trace, Trace]
export const filled = (row: Trace) => Number((row.filled ?? 0) > 0)

export function changes([a, b, c, d]: Cells) {
  const first = filled(a)
  const middle = filled(b)
  const other = filled(c)
  const last = filled(d)
  return {
    gained: last > first,
    lost: last < first,
    depends: middle - first !== last - other,
    todayFirst: [middle - first, last - middle],
    historyFirst: [other - first, last - other],
  }
}
function totals(cells: Cells[]) {
  const counts = [0, 0, 0, 0]
  let gained = 0,
    lost = 0,
    depends = 0,
    noOrder = 0
  const todayFirst = [0, 0],
    historyFirst = [0, 0]
  for (const row of cells) {
    const effect = changes(row)
    row.forEach((item, i) => {
      counts[i] += filled(item)
    })
    gained += Number(effect.gained)
    lost += Number(effect.lost)
    depends += Number(effect.depends)
    noOrder += Number(row[0].status === 'no_source_order')
    for (let i = 0; i < 2; i++) {
      todayFirst[i] += effect.todayFirst[i]
      historyFirst[i] += effect.historyFirst[i]
    }
  }
  return { plans: cells.length, counts, gained, lost, depends, noOrder, todayFirst, historyFirst }
}
export type Trial = {
  rows: Cells[]
  groups: Record<Selection, ReturnType<typeof totals>>
  fees: [number, number]
  final: [number | null, number | null]
}
export type Review = Record<Delay, Trial>

// Reopen a single day on a copy. Directly consume the prior settled cash and
// shares, even across holidays. Only A and D can ever be previous-day inputs.
export function channelPaths(plans: Entry[], capital: Principal, single: Single): Review {
  if (single !== 'email' && single !== 'phone') throw Error('Expected one starting channel')
  const left = compare(plans, capital, single)
  const right = compare(plans, capital, 'both')
  function review(wait: Delay): Trial {
    const index = waits.indexOf(wait)
    const a = left[index]
    const d = right[index]
    const rows = plans.map((p, i): Cells => {
      const original = left[0].rows[i]
      function replace(previous: Trace | undefined, channel: Single | 'both') {
        return oneDay(
          p,
          capital,
          previous?.cash ?? capital * 100,
          previous?.held ?? 0,
          original.ordered === null
            ? { status: 'no_source_order', via: null, start: null }
            : activation(p, wait, channel),
        )
      }
      return [a.rows[i], replace(a.rows[i - 1], 'both'), replace(d.rows[i - 1], single), d.rows[i]]
    })
    return {
      rows,
      groups: {
        all: totals(rows),
        buy: totals(rows.filter((_, i) => plans[i].side === 'buy')),
        sell: totals(rows.filter((_, i) => plans[i].side === 'sell')),
      },
      fees: [a.fees, d.fees],
      final: [a.final, d.final],
    }
  }
  return { 1: review(1), 5: review(5), 15: review(15), 30: review(30) }
}
