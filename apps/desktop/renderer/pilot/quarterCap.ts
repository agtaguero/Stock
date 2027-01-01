// Isolated Q-CAP / 1 recipients. Fixed public simulations, never user holdings.
import {
  activation,
  capitals,
  fees,
  modes,
  oneDay,
  quantity,
  waits,
  type CheckedTrace,
  type Mode,
  type Principal,
  type Ready,
  type Wait,
} from './cohortLedger'
import { requireOk, summarize, type Statement, type Summary } from './quarterLedger'
import { mark, period, schedule, scheduledOrders } from './quarterSample'
import type { Entry } from './cohortInput'

export const patterns = ['B', 'buys', 'sells'] as const
export const policies = ['keep', 'block', 'trim', 'upper'] as const
export type Pattern = (typeof patterns)[number]
export type Policy = (typeof policies)[number]
export const patternsCN = { B: 'B 队原计划', buys: '连续买入', sells: '连续卖出' }
export const policiesCN = {
  keep: '只查收盘',
  block: '整笔拦截',
  trim: '按限价减量',
  upper: '按上沿减量',
}

export type Decision = {
  id: string
  cash: number
  held: number
  limit: number
  mark: number
  requested: number
  allowed: number
  proposedCash: number
  proposedHolding: number
  finalCash: number
  finalHolding: number
}
export type CapRun = {
  policy: Policy
  summary: Summary
  daysOver: number
  excess: number
  blocked: number
  trimmed: number
  unfilled: number
  statement: Statement
  rows: CheckedTrace[]
  checks: Decision[]
}

export function signals(pattern: Pattern) {
  if (pattern === 'B') return schedule('B')
  if (pattern === 'buys') return scheduledOrders(i => (i % 6 < 3 ? 'buy' : i % 6 === 4 ? 'sell' : null))
  requireOk(pattern === 'sells', '请选择固定的买卖计划。')
  return scheduledOrders(i =>
    [1, 3].includes(i % 7) ? 'buy' : [0, 4, 5].includes(i % 7) ? 'sell' : null,
  )
}

export const over = (cash: number, holding: number) => BigInt(holding) * 65n > BigInt(cash) * 35n

// The decision accepts no same-day tape, closing mark or future sell plan.
export function decide(
  principal: Principal,
  cash: number,
  held: number,
  limit: number,
  upper: number,
  policy: Policy,
) {
  requireOk(
    capitals.includes(principal) &&
      policies.includes(policy) &&
      [cash, held, limit, upper].every(n => Number.isSafeInteger(n) && n >= 0) &&
      limit > 0 &&
      upper >= limit,
    '买入核对条件不全。',
  )
  const requested = quantity(Math.min(principal * 15, cash), limit)
  const mark = policy === 'upper' ? upper : limit
  function projection(n: number) {
    const gross = n * limit
    const rest = cash - gross - fees(gross, false)
    const stock = (held + n) * mark
    requireOk(rest >= 0 && Number.isSafeInteger(rest + stock), '预计持仓超出范围。')
    return { rest, stock }
  }
  const { rest: proposedCash, stock: proposedHolding } = projection(requested)
  let allowed = requested
  let finalCash = proposedCash,
    finalHolding = proposedHolding
  if (policy !== 'keep') {
    while (allowed && over(finalCash, finalHolding)) {
      allowed = policy === 'block' ? 0 : allowed - 100
      const projected = projection(allowed)
      finalCash = projected.rest
      finalHolding = projected.stock
    }
  }
  return {
    cash,
    held,
    limit,
    mark,
    requested,
    allowed,
    proposedCash,
    proposedHolding,
    finalCash,
    finalHolding,
  }
}

export function recipients(plans: Entry[], principal: Principal, mode: Mode, wait: Wait) {
  requireOk(
    plans.length > 0 && capitals.includes(principal) && modes.includes(mode) && waits.includes(wait),
    '请选择规定的条件。',
  )
  const seen = new Set<string>()
  let cash = principal * 100,
    held = 0
  const times: Ready[] = plans.map((p, i) => {
    requireOk(!seen.has(p.id) && (!i || plans[i - 1].day < p.day), '计划重复或乱序。')
    seen.add(p.id)
    if (wait) {
      const original = oneDay(p, principal, cash, held, activation(p, 0, 'both'))
      cash = original.cash
      held = original.held
      if (!original.ordered) return { status: 'no_source_order', start: null, via: null }
    }
    return activation(p, wait, mode)
  })
  return policies.map(policy => {
    const checks: Decision[] = []
    let balance = principal * 100,
      shares = 0
    const rows = plans.map((p, i) => {
      const when = times[i]
      let allowed: number | undefined
      if (when.status === 'ready' && p.side === 'buy') {
        const entry = decide(principal, balance, shares, p.limit, p.high, policy)
        checks.push({ id: p.id, ...entry })
        allowed = entry.allowed
      }
      const row = oneDay(p, principal, balance, shares, when, allowed)
      balance = row.cash
      shares = row.held
      return row
    })
    return { policy, rows, checks }
  })
}

export function experiment(plans: Entry[], principal: Principal, mode: Mode, wait: Wait): CapRun[] {
  return recipients(plans, principal, mode, wait).map(({ policy, rows, checks }) => {
    const statement = mark(principal, plans, rows)
    return {
      policy,
      summary: summarize(period, statement),
      daysOver: statement.rows.filter(x => over(x.cash!, x.holding!)).length,
      excess: checks.filter(x => x.requested && over(x.proposedCash, x.proposedHolding)).length,
      blocked: rows.filter(x => x.status === 'blocked').length,
      trimmed: checks.filter(x => x.allowed > 0 && x.allowed < x.requested).length,
      unfilled: rows.filter(x => x.status === 'unfilled').length,
      statement,
      rows,
      checks,
    }
  })
}
