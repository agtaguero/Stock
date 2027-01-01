// Two independent cash accounts. Neither recording a note nor filtering the
// view can create the source order needed to start a simulated follow-up.
import type { Viewed } from './channelNotes'
import {
  compare,
  oneDay,
  waits,
  type Principal,
  type Ready,
  type Mode,
  type Trace,
  type Selection,
} from './cohortLedger'
import type { Delay, Single } from './channelPaths'

export type Qualifier = Ready['status'] | 'missing' | 'late'
export type ReadRow = { base: Trace; seen: Trace; reason: Qualifier }

const routes = ['phone', 'email'] as const

export function requireView(
  item: Viewed,
  wait: Delay,
  mode: Mode,
  base: Trace,
): { start: Ready; reason: Qualifier } {
  const blocked = (reason: Exclude<Qualifier, 'ready'>) => ({
    start: {
      status:
        reason === 'late'
          ? ('expired' as const)
          : reason === 'missing'
            ? ('unconfirmed' as const)
            : reason,
      via: null,
      start: null,
    },
    reason,
  })
  if (
    base.status === 'no_source_order' ||
    base.status === 'expired' ||
    base.status === 'failed' ||
    base.status === 'unconfirmed'
  )
    return blocked(base.status)
  let first = Infinity
  let via: Mode | null = null
  let late = false
  for (const key of routes) {
    if (mode !== 'both' && mode !== key) continue
    const { known, delivered } = item.plan[key]
    const note = item[key]
    const stop = item.plan.stop
    if (known === null || delivered === null || known >= stop || delivered + 60 * wait >= stop || !note)
      continue
    if (note.recorded >= stop) {
      late = true
      continue
    }
    // Finish the minimum wait since delivery, not another wait after reading.
    const when = Math.max(note.recorded, delivered + 60 * wait, known)
    if (when < first) {
      first = when
      via = key
    } else if (when === first) via = 'both'
  }
  if (!via) return blocked(late ? 'late' : 'missing')
  if (base.start === null || first < base.start) throw Error('Read precedes delivery')
  return { start: { status: 'ready', via, start: first }, reason: 'ready' }
}

function percentile(values: number[]) {
  if (!values.length) return null
  const sorted = values.sort((a, b) => a - b)
  return [
    values.length,
    sorted[Math.ceil(values.length * 0.5) - 1],
    sorted[Math.ceil(values.length * 0.95) - 1],
  ] as const
}

function times(eligible: Viewed[], key: Single) {
  const arrival: number[] = [],
    evidence: number[] = [],
    seen: number[] = [],
    extra: number[] = []
  let failed = 0,
    unknown = 0,
    recorded = 0,
    late = 0
  for (const item of eligible) {
    const { known, delivered } = item.plan[key]
    const note = item[key]
    const stop = item.plan.stop
    if (note) {
      if (note.recorded < stop) recorded++
      else late++
    }
    if (known === null || known >= stop) unknown++
    else if (delivered === null) failed++
    else {
      arrival.push(delivered)
      evidence.push(known - delivered)
      if (note && note.recorded < stop) {
        seen.push(note.seen - delivered)
        extra.push(note.recorded - note.seen)
      }
    }
  }
  return {
    source: eligible.length,
    proofs: arrival.length,
    failed,
    unknown,
    recorded,
    late,
    matched: seen.length,
    orphan: recorded - seen.length,
    proofOnly: arrival.length - seen.length,
    arrival: percentile(arrival),
    evidence: percentile(evidence),
    seen: percentile(seen),
    extra: percentile(extra),
  }
}
export function readSummary(items: Viewed[], rows: ReadRow[], side: Selection) {
  let total = 0,
    base = 0,
    seen = 0,
    gained = 0,
    lost = 0,
    starts = 0,
    later = 0,
    missing = 0,
    late = 0
  const eligible: Viewed[] = []
  for (const [i, row] of rows.entries()) {
    const item = items[i]
    if (side !== 'all' && side !== item.plan.side) continue
    total++
    if (row.reason === 'no_source_order') continue
    eligible.push(item)
    const before = Number((row.base.filled ?? 0) > 0),
      after = Number((row.seen.filled ?? 0) > 0)
    base += before
    seen += after
    gained += Number(after > before)
    lost += Number(after < before)
    if (row.reason === 'ready') {
      starts++
      later += Number(row.seen.start! > row.base.start!)
    } else if (row.reason === 'missing') missing++
    else if (row.reason === 'late') late++
  }
  return {
    total,
    base,
    seen,
    gained,
    lost,
    starts,
    later,
    missing,
    late,
    phone: times(eligible, 'phone'),
    email: times(eligible, 'email'),
  }
}
export function compareViews(items: Viewed[], capital: Principal, mode: Mode) {
  const original = compare(
    items.map(p => p.plan),
    capital,
    mode,
  )
  const review = {} as Record<Delay, ReturnType<typeof replay>>
  for (const [index, wait] of waits.entries()) {
    if (wait) review[wait] = replay(items, capital, mode, wait, original[index])
  }
  return review
}
function replay(
  items: Viewed[],
  capital: Principal,
  mode: Mode,
  wait: Delay,
  original: ReturnType<typeof compare>[number],
) {
  let cash = capital * 100,
    held = 0,
    paid = 0
  const rows = items.map((view, i) => {
    const base = original.rows[i]
    const { start, reason } = requireView(view, wait, mode, base)
    const seen = oneDay(view.plan, capital, cash, held, start)
    cash = seen.cash
    held = seen.held
    paid += seen.fees ?? 0
    return { base, seen, reason }
  })
  const group = (side: Selection) => readSummary(items, rows, side)
  return {
    rows,
    fees: [original.fees, paid],
    final: [original.final, rows.at(-1)!.seen.value],
    summary: { all: group('all'), buy: group('buy'), sell: group('sell') },
  }
}
export type ReadTrial = ReturnType<typeof replay>
