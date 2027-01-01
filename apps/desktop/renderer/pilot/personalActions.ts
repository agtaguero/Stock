// Decisions are joined AFTER the two independent ledgers have settled.
import { compareViews, type ReadRow } from './channelRead'
import type { Mode, Principal, Selection } from './cohortLedger'
import type { Delay } from './channelPaths'
import type { Personal, Choice } from './personalInput'

export const states = ['blank', 'skip', 'pending', 'unfilled', 'partial', 'complete'] as const
export const reasons = [
  'blank',
  'unissued',
  'channel',
  'failed',
  'unconfirmed',
  'unseen',
  'expired',
  'after',
  'early',
  'same',
  'late',
  'other',
  'paired',
] as const
export type State = (typeof states)[number]
export type Check = (typeof reasons)[number]
export type PersonalRow = {
  state: State
  reason: Check
  ready: number | null
  lag: number | null
  late: boolean | null
  delta: number | null
}

function classify(c: Choice | null): State {
  if (!c) return 'blank'
  if (c.ordered === null) return 'skip'
  if (c.filled === null) return 'pending'
  if (c.filled === 0) return 'unfilled'
  return c.filled === c.ordered ? 'complete' : 'partial'
}

export function priceDelta(money: number, qty: number, notional: number, shares: number) {
  // Cross-products can exceed Number.MAX_SAFE_INTEGER. Round only the final signed difference.
  const a = (BigInt(money) * BigInt(shares) - BigInt(notional) * BigInt(qty)) * 10n
  const b = BigInt(qty) * BigInt(shares)
  const units = ((a < 0n ? -a : a) * 2n + b) / (2n * b)
  return Number(a < 0n ? -units : units)
}

function check({ viewed, choice: c }: Personal, paper: ReadRow, mode: Mode, delay: Delay): PersonalRow {
  const { plan } = viewed
  let ready: number | null = null
  const build = (
    reason: Check,
    lag: number | null = null,
    delta: number | null = null,
  ): PersonalRow => ({
    state: classify(c),
    reason,
    ready,
    lag,
    late: c ? c.logged >= plan.stop : null,
    delta,
  })
  if (!c) return build('blank')
  if (paper.reason === 'no_source_order') return build('unissued')
  if (mode !== 'both' && mode !== c.route) return build('channel')
  const { known, delivered } = plan[c.route]
  if (known === null) return build('unconfirmed')
  if (delivered === null) return build('failed')
  const note = viewed[c.route]
  if (!note) return build('unseen')
  ready = Math.max(known, delivered + delay * 60, note.recorded)
  if (ready >= plan.stop) return build('expired')
  if (c.decision >= plan.stop) return build('after')
  if (c.decision < ready) return build('early')
  if (c.decision === ready) return build('same')
  if (c.logged >= plan.stop) return build('late')
  const sim = paper.seen
  if (sim.via !== 'both' && sim.via !== c.route) return build('other')
  if (sim.start !== ready) throw Error('同路起点不符')
  const delta =
    sim.filled && sim.notional && c.filled && c.amount
      ? priceDelta(c.amount, c.filled, sim.notional, sim.filled)
      : null
  return build('paired', c.decision - note.seen, delta)
}

function summarize(entries: Personal[], rows: PersonalRow[], paperRows: ReadRow[], scope: Selection) {
  let total = 0,
    late = 0,
    orders = 0,
    reported = 0,
    paper = 0,
    pairs = 0,
    paid = 0,
    known = 0
  const lags: number[] = []
  const counts = Object.fromEntries(states.map(k => [k, 0])) as Record<State, number>
  const byReason = Object.fromEntries(reasons.map(k => [k, 0])) as Record<Check, number>
  for (const [i, item] of entries.entries()) {
    if (scope !== 'all' && scope !== item.viewed.plan.side) continue
    const r = rows[i],
      c = item.choice
    total++
    counts[r.state]++
    byReason[r.reason]++
    if (r.late) late++
    if (c && c.ordered !== null) {
      orders++
      if (c.fee !== null) {
        known++
        paid += c.fee
      }
    }
    if (r.lag === null) continue
    lags.push(r.lag)
    if (c?.filled) reported++
    if (paperRows[i].seen.filled) paper++
    if (r.delta !== null) pairs++
  }
  lags.sort((a, b) => a - b)
  const n = lags.length
  return {
    total,
    counts,
    reasons: byReason,
    late,
    orders,
    fees: [known, known ? paid : null, orders - known] as const,
    times: n ? ([n, lags[Math.ceil(n / 2) - 1], lags[Math.ceil(n * 0.95) - 1]] as const) : null,
    reported,
    paper,
    pairs,
  }
}

export function compareActions(entries: Personal[], capital: Principal, mode: Mode) {
  const cases = compareViews(
    entries.map(x => x.viewed),
    capital,
    mode,
  )
  function scenario(delay: Delay) {
    const replay = cases[delay]
    const rows = entries.map((e, i) => check(e, replay.rows[i], mode, delay))
    const group = (scope: Selection) => summarize(entries, rows, replay.rows, scope)
    return { rows, summary: { all: group('all'), buy: group('buy'), sell: group('sell') }, replay }
  }
  return { 1: scenario(1), 5: scenario(5), 15: scenario(15), 30: scenario(30) }
}
export type PersonalTrial = ReturnType<typeof compareActions>[1]
