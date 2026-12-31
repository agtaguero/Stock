// Independent browser ledger. All cash and prices in fen, volumes in shares,
// time in whole seconds after 09:30. Only the fields of validated CSVs enter.
import type { Entry, Side, Tick } from './cohortInput'

export const capitals = [100_000, 200_000, 300_000, 1_000_000] as const
export const waits = [0, 1, 5, 15, 30] as const
export const modes = ['both', 'phone', 'email'] as const
export const outcomes = [
  'failed',
  'unconfirmed',
  'expired',
  'no_position',
  'no_cash',
  'unfilled',
  'partial',
  'complete',
  'no_source_order',
] as const
export type Mode = (typeof modes)[number]
export type Outcome = (typeof outcomes)[number]
export type Selection = Side | 'all'
export type Wait = (typeof waits)[number]
export type Principal = (typeof capitals)[number]
export type Ready = {
  status: 'ready' | 'expired' | 'failed' | 'unconfirmed' | 'no_source_order'
  via: Mode | 'team' | null
  start: number | null
}
export type Reason =
  | 'complete'
  | 'not_after_activation'
  | 'expired'
  | 'insufficient_evidence'
  | 'stale'
  | 'unknown'
  | 'halted'
  | 'locked_up'
  | 'locked_down'
  | 'outside_band'
  | 'outside_limit'
  | 'no_lot'
  | 'filled'
type Step = [Reason, number, number | null, number]
export type Trace = {
  id: string
  status: Outcome
  via: Ready['via']
  start: number | null
  ordered: number | null
  filled: number | null
  cancelled: number | null
  notional: number | null
  fees: number | null
  cash: number
  held: number
  sellable: number
  value: number | null
  steps: Step[]
}
export type CheckedTrace = Omit<Trace, 'status'> & { status: Outcome | 'blocked' }
export type Ledger = {
  rows: Trace[]
  fees: number
  final: number | null
  counts: Record<Selection, number[]>
}

export function activation(p: Entry, wait: Wait, mode: Mode): Ready {
  if (!wait) return { status: 'ready', via: 'team', start: 0 }
  const channels = mode === 'both' ? (['phone', 'email'] as const) : [mode]
  let failed = 0
  let via: Mode | null = null
  let first = Infinity
  for (const choice of channels) {
    const event = p[choice]
    if (event.known === null || event.known >= p.stop) continue
    if (event.delivered === null) {
      failed++
      continue
    }
    // Earliest proved activation, never the delivery of one channel paired
    // with the proof of another. A proof cannot backdate eligibility.
    const instant = Math.max(event.known, event.delivered + wait * 60)
    if (instant < first) {
      first = instant
      via = choice
    } else if (instant === first) via = 'both'
  }
  if (via === null)
    return { status: failed === channels.length ? 'failed' : 'unconfirmed', via: null, start: null }
  return { status: first < p.stop ? 'ready' : 'expired', via, start: first }
}

export function fees(notional: number, sell: boolean) {
  if (!notional) return 0
  const cost = (units: bigint) => Number((BigInt(notional) * units + 50_000n) / 100_000n)
  return Math.max(500, cost(30n)) + cost(1n) + (sell ? cost(50n) : 0)
}
export function quantity(funds: number, limit: number) {
  // The largest possible single budget is 15 million fen. Start from the
  // cash-only maximum and reduce until the total including fees fits.
  let lots = Math.floor(funds / (limit * 100))
  while (lots) {
    const price = lots * 100 * limit
    if (price + fees(price, false) <= funds) break
    lots--
  }
  return lots * 100
}
function reason(p: Entry, t: Tick, start: number, remaining: number, price: number): Reason {
  if (!remaining && t.available < p.stop) return 'complete'
  if (t.event <= start) return 'not_after_activation'
  if (t.available >= p.stop) return 'expired'
  if (t.kind !== 'print') return 'insufficient_evidence'
  if (t.available - t.event > 5) return 'stale'
  if (t.status !== 'trading') return t.status
  if (Math.min(t.price, price) < p.low || Math.max(t.price, price) > p.high) return 'outside_band'
  if (p.side === 'buy' ? price > p.limit : price < p.limit) return 'outside_limit'
  return t.volume >= 1000 ? 'filled' : 'no_lot'
}

export function oneDay(
  p: Entry,
  capital: Principal,
  openingCash: number,
  previous: number,
  start: Ready,
): Trace
export function oneDay(
  p: Entry,
  capital: Principal,
  openingCash: number,
  previous: number,
  start: Ready,
  ceiling: number | undefined,
): CheckedTrace
export function oneDay(
  p: Entry,
  capital: Principal,
  openingCash: number,
  previous: number,
  start: Ready,
  ceiling?: number,
): CheckedTrace {
  const sell = p.side === 'sell'
  let cash = openingCash
  let held = previous
  let charged = 0
  let notional = 0
  let filled = 0
  const steps: Step[] = []
  if (
    ceiling !== undefined &&
    (sell || start.status !== 'ready' || !Number.isSafeInteger(ceiling) || ceiling < 0 || ceiling % 100)
  )
    throw Error('Invalid buy ceiling')
  const requested =
    start.status !== 'ready' ? 0 : sell ? previous : quantity(Math.min(capital * 15, cash), p.limit)
  const target = Math.min(requested, ceiling ?? requested)
  let status: CheckedTrace['status']
  if (start.status !== 'ready') status = start.status
  else if (requested && !target) status = 'blocked'
  else if (!target) status = sell ? 'no_position' : 'no_cash'
  else {
    if (start.start === null) throw Error('Missing proof')
    for (const tick of p.tape) {
      const price = tick.price + (sell ? -1 : 1)
      const why = reason(p, tick, start.start, target - filled, price)
      if (why !== 'filled') {
        steps.push([why, 0, null, 0])
        continue
      }
      const count = Math.min(target - filled, Math.floor(tick.volume / 1000) * 100)
      const gross = price * count
      notional += gross
      filled += count
      const next = fees(notional, sell)
      const increment = next - charged
      charged = next
      cash += (sell ? gross : -gross) - increment
      held += sell ? -count : count
      steps.push(['filled', count, price, increment])
    }
    status = filled === 0 ? 'unfilled' : filled === target ? 'complete' : 'partial'
  }
  const value = p.close === null ? (held ? null : cash) : cash + p.close * held
  if (
    [notional, charged, cash, held, ...(value === null ? [] : [value])].some(
      x => !Number.isSafeInteger(x) || x < 0,
    )
  ) {
    throw Error('Cash or position outside supported range')
  }
  return {
    id: p.id,
    status,
    via: start.via,
    start: start.start,
    ordered: target || null,
    filled: target ? filled : null,
    cancelled: target ? target - filled : null,
    notional: target ? notional : null,
    fees: target ? charged : null,
    cash,
    held,
    sellable: sell ? held : previous,
    value,
    steps,
  }
}

function replay(plans: Entry[], capital: Principal, mode: Mode, wait: Wait, original?: Ledger): Ledger {
  const rows: Trace[] = []
  const counts = { all: outcomes.map(() => 0), buy: outcomes.map(() => 0), sell: outcomes.map(() => 0) }
  let paid = 0
  let cash = capital * 100
  let held = 0
  for (const [index, p] of plans.entries()) {
    const start: Ready =
      original?.rows[index].ordered === null
        ? { status: 'no_source_order', via: null, start: null }
        : activation(p, wait, mode)
    const row = oneDay(p, capital, cash, held, start)
    const i = outcomes.indexOf(row.status)
    counts.all[i]++
    counts[p.side][i]++
    paid += row.fees ?? 0
    rows.push(row)
    cash = row.cash
    held = row.held
  }
  return { rows, fees: paid, final: rows.at(-1)!.value, counts }
}

export function compare(plans: Entry[], capital: Principal, mode: Mode): Ledger[] {
  if (!plans.length || !capitals.includes(capital) || !modes.includes(mode))
    throw Error('Invalid cohort')
  const team = replay(plans, capital, mode, 0)
  return waits.map(wait => (wait ? replay(plans, capital, mode, wait, team) : team))
}
