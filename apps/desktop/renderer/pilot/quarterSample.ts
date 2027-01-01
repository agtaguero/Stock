// Q-LAG / 1. Signals only use the session number and the preceding close.
import { compare, waits, type Principal, type Mode, type Trace, type CheckedTrace } from './cohortLedger'
import type { Entry, Tick, Proof } from './cohortInput'
import {
  calendar,
  requireOk,
  type Book,
  type Statement,
  type Costs,
  type Review,
  type Evidence,
} from './quarterLedger'

export const period = '2026Q4'
const days = calendar(period)
export const demoCosts: Costs = { data: 18000, model: 12000, notice: 1500, infra: 6000, existing: 30000 }
const templates = { A: [20, 0, 17], B: [4, 0, 2], C: [6, 1, 4], D: [4, 1, 3] } as const
type Team = keyof typeof templates | 'BASE'

export function close(i: number) {
  return i < 0 ? 2000 : 1935 + i + Math.abs((i % 16) - 8) * 13 + ((i * 19) % 33)
}
function receipt(i: number, phone: boolean): Proof {
  const n = Math.floor(i / 2)
  if (n % 11 === 3) return { delivered: null, known: null }
  if (n % 13 === 5) return { delivered: null, known: phone ? 8 : 22 }
  if (phone) {
    if (n % 7 === 4) return { delivered: null, known: 19 }
    return { delivered: 7 + (n % 13), known: n % 7 === 1 ? 120 : 25 }
  }
  return n % 9 === 6
    ? { delivered: null, known: null }
    : { delivered: 30 + ((n * 3) % 23), known: n % 8 === 7 ? 3000 : 55 }
}

export function schedule(team: Team): Entry[] {
  return scheduledOrders(i => {
    const [cycle, long, exit] = team === 'BASE' ? [days.length, 0, days.length - 1] : templates[team]
    return i % cycle === long ? 'buy' : i % cycle === exit ? 'sell' : null
  })
}

export function scheduledOrders(signal: (i: number) => 'buy' | 'sell' | null): Entry[] {
  const result: Entry[] = []
  days.forEach((day, i) => {
    const side = signal(i)
    if (side === null) return
    const buy = side === 'buy'
    const anchor = close(i - 1)
    const tape: Tick[] = [1, 66, 99, 150, 345, 398, 929, 1005, 1850, 1955, 2100].map((event, j) => ({
      event,
      available: event + (j && (2 * i + j) % 19 === 0 ? 7 : j % 3),
      volume: j ? 500 * (1 + ((i + 9 * j) % 31)) : 90000,
      price: anchor + ((17 * i + 11 * j) % 47) - 23,
      status: j && (i + 3 * j) % 17 === 0 ? 'halted' : 'trading',
      kind: j && (i + 2 * j) % 13 === 0 ? 'snapshot' : 'print',
    }))
    result.push({
      id: 'P' + String(i + 1).padStart(3, '0'),
      revision: 1,
      day,
      side: buy ? 'buy' : 'sell',
      limit: anchor + (buy ? 40 : -40),
      low: 1500,
      high: 2500,
      close: close(i),
      stop: [2350, 1250, 2400, 525, 2300, 1750, 2500][Math.floor(i / 2) % 7]!,
      end: 'expiry',
      phone: receipt(i, true),
      email: receipt(i, false),
      tape,
    })
  })
  return result
}
function measure(signals: Entry[], rows: Trace[], channel: 'phone' | 'email'): Evidence {
  const sent: number[] = [],
    known: number[] = []
  let failed = 0,
    unknown = 0
  rows.forEach((row, i) => {
    const plan = signals[i]!
    requireOk(row.id === plan.id, '原始模拟单与凭证错位。')
    if (row.ordered === null) return
    const proof = plan[channel]
    if (proof.known === null || proof.known >= plan.stop) unknown++
    else if (proof.delivered === null) failed++
    else {
      sent.push(proof.delivered)
      known.push(proof.known)
    }
  })
  function median(values: number[]) {
    if (!values.length) return null
    values.sort((a, b) => a - b)
    const half = Math.floor(values.length / 2)
    return values.length % 2 ? values[half]! : (values[half - 1]! + values[half]!) / 2
  }
  return {
    confirmed: sent.length,
    failed,
    unknown,
    delivered: median(sent),
    known: median(known),
    p95: sent[Math.ceil(sent.length * 0.95) - 1] ?? null,
  }
}
export function mark(principal: Principal, plans: Entry[], orders: CheckedTrace[]): Statement {
  const entries = new Map(plans.map((p, i) => [p.day, orders[i]!]))
  const capital = principal * 100
  let cash = capital,
    shares = 0
  return {
    capital,
    rows: days.map((date, i) => {
      const row = entries.get(date)
      if (row) {
        cash = row.cash
        shares = row.held
      }
      const holding = shares * close(i),
        equity = cash + holding
      if (row) requireOk(equity === row.value, '收盘估值与成交账不符。')
      return {
        date,
        equity,
        holding,
        fees: row?.fees ?? 0,
        plans: row ? 1 : 0,
        filled: row?.filled ? 1 : 0,
        cash,
        shares,
        outcome: row?.status ?? null,
      }
    }),
  }
}

export function sample(principal: Principal, mode: Mode): Review {
  const accounts: Review['accounts'] = {}
  const orders: Partial<Record<Book, Trace[]>> = {}
  const signals = schedule('B')
  const paths = compare(signals, principal, mode)
  for (const [i, wait] of waits.entries()) {
    const key = wait ? (('B' + wait) as Book) : 'B'
    const rows = paths[i]!.rows
    orders[key] = rows
    accounts[key] = mark(principal, signals, rows)
  }
  for (const team of ['BASE', 'A', 'C', 'D'] as const) {
    const plans = schedule(team)
    const rows = compare(plans, principal, 'both')[0]!.rows
    orders[team] = rows
    accounts[team] = mark(principal, plans, rows)
  }
  return {
    period,
    accounts,
    mode,
    orders,
    signals,
    messages: {
      phone: measure(signals, orders.B!, 'phone'),
      email: measure(signals, orders.B!, 'email'),
    },
  }
}
