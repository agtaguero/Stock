// Compare settled ledgers in integer fen. No clock or plan can be changed by the comparison.
import type { Entry } from './cohortInput'
import {
  compare,
  waits,
  type Ledger,
  type Trace,
  type Principal,
  type Mode,
  type Wait,
} from './cohortLedger'

type Maybe = number | null
export const parts = ['carry', 'price', 'extra', 'fees'] as const
export type Part = (typeof parts)[number]
export type Day = {
  id: string
  opening: number
  common: number
  difference: number
  change: Maybe
  edge: Maybe
} & Record<Part, Maybe>
const safe = (x: number) => {
  if (!Number.isSafeInteger(x)) throw Error('日结金额超出复核范围')
  return x
}

function prefix(t: Trace, goal: number) {
  let amount = 0,
    matched = 0,
    filled = 0,
    cost = 0
  for (const [kind, q, price, fee] of t.steps) {
    if (kind !== 'filled') {
      if (q || price !== null || fee) throw Error('未成交的步骤不应计价')
      continue
    }
    if (
      !price ||
      !Number.isSafeInteger(price) ||
      price < 0 ||
      !Number.isSafeInteger(q) ||
      q <= 0 ||
      q % 100 ||
      !Number.isSafeInteger(fee) ||
      fee < 0
    )
      throw Error('成交证据不完整')
    matched += price * Math.min(q, Math.max(0, goal - filled))
    amount += price * q
    filled += q
    cost += fee
  }
  if (
    filled < goal ||
    filled !== (t.filled ?? 0) ||
    safe(amount) !== (t.notional ?? 0) ||
    safe(cost) !== (t.fees ?? 0)
  )
    throw Error('逐笔与总量不符')
  return safe(matched)
}

function sum(rows: Day[], part: Part): Maybe {
  let n = 0
  for (const row of rows) {
    const v = row[part]
    if (v === null) return null
    n = safe(n + v)
  }
  return n
}
function value(row: Trace, price: Maybe) {
  const stock = price === null && row.held ? null : row.held * (price ?? 0)
  const actual = stock === null ? null : safe(row.cash + stock)
  if (row.value !== actual) throw Error('收盘资产与持股不符')
  return actual
}
const gap = (left: Maybe, right: Maybe) => (left === null || right === null ? null : safe(right - left))

export function bridge(plans: Entry[], early: Ledger, late: Ledger) {
  if (!plans.length || plans.length !== early.rows.length || plans.length !== late.rows.length)
    throw Error('缺少日结')
  const rows = plans.map<Day>((p, i) => {
    const a = early.rows[i],
      b = late.rows[i]
    if (a.id !== p.id || b.id !== p.id) throw Error('日结与计划不一致')
    const opening = i ? late.rows[i - 1].held - early.rows[i - 1].held : 0
    const yesterday = plans[i - 1]?.close ?? null
    const qtyA = a.filled ?? 0,
      qtyB = b.filled ?? 0
    const sign = p.side === 'buy' ? 1 : -1
    const difference = qtyB - qtyA,
      common = Math.min(qtyA, qtyB)
    const matchedA = prefix(a, common),
      matchedB = prefix(b, common)
    const price = safe(sign * (matchedA - matchedB))
    const fees = safe((a.fees ?? 0) - (b.fees ?? 0))
    const carry = !opening
      ? 0
      : p.close === null || yesterday === null
        ? null
        : safe(opening * (p.close - yesterday))
    const restA = (a.notional ?? 0) - matchedA,
      restB = (b.notional ?? 0) - matchedB
    const extra = !difference
      ? 0
      : p.close === null
        ? null
        : safe(sign * (p.close * difference - restB + restA))
    const edge = gap(value(a, p.close), value(b, p.close))
    const previous = i ? gap(early.rows[i - 1].value, late.rows[i - 1].value) : 0
    const change = gap(previous, edge)
    if (b.held - a.held !== opening + sign * difference) throw Error('持仓结转不符')
    if (
      carry !== null &&
      extra !== null &&
      change !== null &&
      safe(carry + price + extra + fees) !== change
    )
      throw Error('日结差额不能复算')
    return { id: p.id, opening, common, difference, carry, price, extra, fees, change, edge }
  })
  const totals = Object.fromEntries(parts.map(k => [k, sum(rows, k)])) as Record<Part, Maybe>
  const missing = rows.filter(row => row.change === null).length
  let best: string | null = null,
    worst: string | null = null,
    hi = 0,
    lo = 0
  if (!missing) {
    for (const day of rows) {
      if (day.change === null) throw Error('缺少当日变化')
      if (day.change > hi) {
        hi = day.change
        best = day.id
      }
      if (day.change < lo) {
        lo = day.change
        worst = day.id
      }
    }
  }
  const mark = plans.at(-1)!.close,
    a = early.rows.at(-1)!,
    b = late.rows.at(-1)!
  const edge = rows.at(-1)!.edge
  const cash = safe(b.cash - a.cash),
    shares = b.held - a.held,
    stock = edge === null ? null : safe(shares * (mark ?? 0))
  if (a.value !== early.final || b.value !== late.final || totals.fees !== early.fees - late.fees)
    throw Error('期末与汇总不符')
  if (stock !== null && safe(cash + stock) !== edge) throw Error('期末差额核对失败')
  if (
    edge !== null &&
    parts.every(k => totals[k] !== null) &&
    parts.reduce((n, k) => safe(n + totals[k]!), 0) !== edge
  )
    throw Error('分项合计核对失败')
  return { rows, summary: { parts: totals, missing, best, worst, cash, shares, stock, edge } }
}
export function compareAmounts(plans: Entry[], capital: Principal, mode: Mode) {
  const books = compare(plans, capital, mode)
  const runs: {
    early: Wait
    late: Wait
    left: Ledger
    right: Ledger
    data: ReturnType<typeof bridge>
  }[] = []
  for (const [i, early] of waits.entries()) {
    for (const [j, late] of waits.entries()) {
      if (early >= late) continue
      const left = books[i],
        right = books[j]
      runs.push({ early, late, left, right, data: bridge(plans, left, right) })
    }
  }
  return runs
}
export type Comparison = ReturnType<typeof compareAmounts>[number]
