// B-POOL / 1. Reconstruct balances from the trades of every order at each event.
// This module has only the frozen inputs. Neither reports nor live data enter it.
import source from '../../../../docs/evidence/p2/shared-input.json'
import {
  capitals,
  modes,
  waits,
  fees,
  quantity,
  type Principal,
  type Mode,
  type Wait,
} from './cohortLedger'

type Proof = (number | null)[]
type Order = {
  key: string
  issued: number
  side: string
  weight: number
  limit: number
  cutoff: number
  phone: Proof
  email: Proof
}
type Attempt = { via: string; at: number; reason: string }
type Trade = [key: string, quantity: number, price: number, fee: number]
export type Priority = 'A1' | 'B1'
export type PoolConfig = { capital: Principal; wait: Wait; channel: Mode; first: Priority }
export type PoolStep = {
  kind: 'opening' | 'apply' | 'cancel' | 'release' | 'print' | 'close'
  at: number
  key: string
  state: string
  trades: Trade[]
  money: [total: number, frozen: number, free: number, fees: number]
  stocks: [total: number, today: number, frozen: number, free: number][]
  remaining: number[]
}
type Instruction = {
  plan: Order
  rank: number
  size: number
  activation: Attempt
  status: string
  stop: number
  fills: { at: number; n: number; price: number }[]
}
export const sharedOrders: readonly Order[] = source.orders
export const stockNames = ['甲', '乙', '丙', '丁']
export const stockOf = (key: string) => source.names.indexOf(key[0])
export const closing = source.close
export function printAt(id: number) {
  const [stock, event, at, price, volume] = source.prints[id - 1]
  if (
    typeof stock !== 'string' ||
    typeof event !== 'number' ||
    typeof at !== 'number' ||
    typeof price !== 'number' ||
    typeof volume !== 'number'
  )
    throw new Error('无效的逐笔输入')
  return { stock, event, at, price, volume }
}
function receipt(order: Order, selection: PoolConfig): Attempt {
  if (!selection.wait) return { at: order.issued, reason: 'ready', via: 'team' }
  const selected = selection.channel === 'both' ? (['phone', 'email'] as const) : [selection.channel]
  const stamps = selected.map(via => {
    const [sent, seen] = order[via]
    if (seen === null || seen + order.issued >= order.cutoff)
      return { via, time: Infinity, failed: null }
    if (sent === null) return { via, time: Infinity, failed: seen + order.issued }
    return { via, time: order.issued + Math.max(sent + selection.wait * 60, seen), failed: null }
  })
  const at = Math.min(...stamps.map(s => s.time))
  if (at === Infinity) {
    if (stamps.every(s => s.failed !== null))
      return { at: Math.max(...stamps.map(s => s.failed!)), reason: 'failed', via: '' }
    return { at: order.cutoff, reason: 'unconfirmed', via: '' }
  }
  if (at >= order.cutoff) return { at: order.cutoff, reason: 'expired', via: '' }
  const route = stamps.filter(s => s.time === at)
  return { at, via: route.length > 1 ? 'both' : route[0].via, reason: 'ready' }
}
function totals(o: Instruction) {
  let filled = 0,
    notional = 0,
    pending = 0
  for (const trade of o.fills) {
    filled += trade.n
    notional += trade.n * trade.price
    if (trade.at >= o.plan.cutoff) pending += trade.n
  }
  const live = o.status === 'accepted'
  const remaining = live ? o.size - filled : 0
  const sell = o.plan.side === 'sell'
  const charged = fees(notional, sell)
  const max = remaining * o.plan.limit
  const held = sell ? 0 : max + fees(notional + max, false) - charged
  return { filled, notional, pending, remaining, charged, held }
}
function statement(book: Instruction[], principal: number) {
  let cash = principal / 5,
    held = 0,
    charged = 0
  const stocks: PoolStep['stocks'] = source.initial.map(w => [
    (principal * w) / 100000,
    0,
    0,
    (principal * w) / 100000,
  ])
  const remaining: number[] = []
  for (const order of book) {
    const t = totals(order)
    const position = stocks[stockOf(order.plan.key)]
    const sell = order.plan.side === 'sell'
    cash += (sell ? t.notional : -t.notional) - t.charged
    charged += t.charged
    held += t.held
    remaining.push(t.remaining)
    position[0] += sell ? -t.filled : t.filled
    if (sell) position[2] += t.remaining
    else position[1] += t.filled
  }
  for (const s of stocks) s[3] = s[0] - s[1] - s[2]
  const money: PoolStep['money'] = [cash, held, cash - held, charged]
  if ([...money, ...remaining, ...stocks.flat()].some(n => !Number.isSafeInteger(n) || n < 0))
    throw new Error('账本余额不符')
  return { money, stocks, remaining }
}
function printable(id: number, orders: Instruction[]) {
  const { stock, event, at, price, volume } = printAt(id)
  let state = 'idle'
  const possible: Instruction[] = []
  const trades: Trade[] = []
  for (const order of orders) {
    const p = order.plan
    if (p.key[0] !== stock || !totals(order).remaining) continue
    const execution = price + (p.side === 'sell' ? -1 : 1)
    let reason = ''
    if (event <= order.activation.at) reason = 'not_after_activation'
    else if (at >= order.stop) reason = 'expired'
    else if (at - event > 5) reason = 'stale'
    else if (id === source.halted) reason = 'halted'
    else if (price < 900 || execution < 900 || price > 1100 || execution > 1100) reason = 'outside_band'
    else if (p.side === 'sell' ? execution < p.limit : execution > p.limit) reason = 'outside_limit'
    else if (volume < 1000) reason = 'no_lot'
    if (!reason) possible.push(order)
    else if (state === 'idle') state = reason
  }
  const side = possible[0]?.plan.side
  const slope = possible.some(o => o.plan.side !== side) ? 0 : side === 'sell' ? 1 : -1
  possible.sort(
    (a, b) =>
      slope * (a.plan.limit - b.plan.limit) || a.activation.at - b.activation.at || a.rank - b.rank,
  )
  let left = 100 * Math.floor(volume / 1000)
  for (const o of possible) {
    if (!left) break
    const t = totals(o)
    const n = Math.min(left, t.remaining)
    const px = price + (o.plan.side === 'sell' ? -1 : 1)
    o.fills.push({ n, price: px, at })
    left -= n
    trades.push([o.plan.key, n, px, totals(o).charged - t.charged])
    state = 'filled'
  }
  return { trades, state }
}
function evaluate(selection: PoolConfig, original?: Set<string>) {
  const initial = selection.capital * 100
  const orders: Instruction[] = sharedOrders.map((p, index) => {
    const swap = selection.first === 'B1' && (p.key === 'B1' || p.key === 'A1')
    const rank = swap ? sharedOrders.findIndex(o => o.key === (p.key === 'A1' ? 'B1' : 'A1')) : index
    const activation =
      original && !original.has(p.key)
        ? { at: p.issued, reason: 'no_source', via: '' }
        : receipt(p, selection)
    const funds = (initial * p.weight) / 100
    return {
      plan: p,
      rank,
      activation,
      stop: p.cutoff === 180 ? (selection.wait ? 370 : 230) : p.cutoff,
      size: p.side === 'sell' ? 100 * Math.floor(funds / 100000) : quantity(funds, p.limit),
      status: 'waiting',
      fills: [],
    }
  })
  const rows: PoolStep[] = []
  function log(at: number, kind: PoolStep['kind'], key = '', state = '', trades: Trade[] = []) {
    rows.push({ kind, key, state, at, trades, ...statement(orders, initial) })
  }
  log(0, 'opening')
  const prints = source.prints.map((_, i) => i + 1)
  prints.splice(source.repeat, 0, source.repeat)
  const seen = new Set<number>()
  const times = new Set([
    ...orders.flatMap(o => [o.plan.cutoff, o.stop, o.activation.at]),
    ...prints.map(id => printAt(id).at),
  ])
  for (const now of Array.from(times).sort((a, b) => a - b)) {
    for (const o of orders)
      if (now === o.plan.cutoff && now < o.stop && totals(o).remaining)
        log(now, 'cancel', o.plan.key, 'waiting')
    for (const o of orders)
      if (now === o.stop && totals(o).remaining) {
        o.status = 'released'
        log(now, 'release', o.plan.key, o.stop > o.plan.cutoff ? 'confirmed' : 'expired')
      }
    const arrivals = orders.filter(o => o.activation.at === now).sort((a, b) => a.rank - b.rank)
    for (const order of arrivals) {
      const p = order.plan
      order.status = order.activation.reason
      if (order.status === 'ready') {
        const state = statement(orders, initial)
        const max = p.limit * order.size
        if (p.side === 'buy' && max + fees(max, false) > state.money[2]) order.status = 'cash'
        else if (p.side === 'sell' && order.size > state.stocks[stockOf(p.key)][3])
          order.status = 'shares'
        else order.status = 'accepted'
      }
      log(now, 'apply', p.key, order.status)
    }
    for (const id of prints)
      if (printAt(id).at === now) {
        if (seen.has(id)) log(now, 'print', String(id), 'duplicate')
        else {
          seen.add(id)
          const { trades, state } = printable(id, orders)
          log(now, 'print', String(id), state, trades)
        }
      }
  }
  log(19800, 'close')
  const last = rows.at(-1)!
  if (last.remaining.some(Boolean)) throw new Error('收盘还有冻结份额')
  const net = last.stocks.reduce((sum, p, i) => sum + p[0] * closing[i], last.money[0])
  return {
    rows,
    orders: orders.map(o => {
      const totalsNow = totals(o)
      const { filled, notional, pending, charged } = totalsNow
      const active = o.status === 'accepted' || o.status === 'released'
      const outcome = active
        ? filled === o.size
          ? 'complete'
          : filled
            ? 'partial'
            : 'unfilled'
        : o.status
      return {
        key: o.plan.key,
        via: o.activation.via,
        at: o.activation.at,
        size: o.size,
        outcome,
        filled,
        released: active ? o.size - filled : 0,
        pending,
        notional,
        fees: charged,
      }
    }),
    profit: net - initial,
    fees: last.money[3],
    extra: last.stocks[0][3] >= 100,
    nextDay: last.stocks.map(s => s[0]),
  }
}

export type PoolTrace = ReturnType<typeof evaluate>
// Use the common closing marks only for the separate end-of-day comparison.
// Existing inventory has the same mark change in either ordering.
export function orderEffects(trace: PoolTrace) {
  return trace.orders.map((order, i) => {
    const mark = closing[stockOf(order.key)] * order.filled
    const buy = sharedOrders[i].side === 'buy'
    return (buy ? mark - order.notional : order.notional - mark) - order.fees
  })
}

export function sharedBook(config: PoolConfig): PoolTrace {
  if (
    !capitals.includes(config.capital) ||
    !waits.includes(config.wait) ||
    !modes.includes(config.channel) ||
    (!config.wait && config.channel !== 'both') ||
    !['A1', 'B1'].includes(config.first)
  )
    throw new Error('请核对对照条件')
  const baseline = evaluate({ ...config, channel: 'both', wait: 0 })
  if (!config.wait) return baseline
  const issued = new Set(
    baseline.orders.filter(p => ['unfilled', 'partial', 'complete'].includes(p.outcome)).map(p => p.key),
  )
  return evaluate(config, issued)
}
