// B-ROLL / 1. Recreate the order journal from the previous walk and the two tapes.
// No access to personal data, model, notification account or saved Python results.
import input from '../../../../docs/evidence/p2/overnight-input.json'
import { fees, quantity } from './cohortLedger'
import { sharedBook, type PoolConfig } from './sharedBook'

export const routes = ['phone', 'email'] as const
export const grants = ['none', 'phone', 'email', 'both'] as const
export const connections = [
  'open',
  'just',
  'exact',
  'changed',
  'batch',
  'cancel',
  'confirmed',
  'close',
  'holiday',
  'next',
  'stale',
  'down',
  'no_phone',
  'late',
] as const
export type Route = (typeof routes)[number]
export type Link = (typeof connections)[number]
export type Renewal = (typeof grants)[number]
export type RollSelection = { link: Link; renewed: Renewal }
export const gap = input.gap
export const timeAt = (link: Link) => {
  const row = input.connects[connections.indexOf(link)]
  if (!row || row[0] !== link || (row[1] !== null && typeof row[1] !== 'number'))
    throw new Error('请核对重连选项')
  return row[1]
}
export type Revision = {
  key: string
  start: number
  until: number
  state: 'order' | 'batch' | 'cancelling' | 'cancelled' | 'filled' | 'finished'
  used: number
  shares: number
  average4: number | null
  remaining: number
  released: number
  position: number
  change: 'unchanged' | 'open' | 'close' | 'increase' | 'decrease'
}
export type RollReceipt = { via: Route; sent: number; delivered: number | null; known: number | null }
export type Timing = {
  at: number | null
  via: Route | 'source' | null
  reason: 'ready' | 'expired' | 'unknown' | 'no_notice'
}
type Fill = [available: number, n: number, price: number, cost: number]
type Entry = [
  time: number,
  reason: string,
  cash: number,
  frozen: number,
  sellable: number,
  locked: number,
  remaining: number,
]
export type Leg = {
  decision: Timing
  result: string
  requested: number
  filled: number
  pending: number
  released: number
  gross: number
  fees: number
  cash: number
  position: number
  sellable: number
  ticks: Fill[]
  ledger: Entry[]
}

export function rollReceipt(m: Revision, via: Route, selection: RollSelection): RollReceipt | null {
  const { link, renewed } = selection
  const connected = timeAt(link)
  if (!routes.includes(via) || !grants.includes(renewed)) throw new Error('请核对测试通道')
  if (
    connected === null ||
    connected >= m.until ||
    (m.start >= gap && renewed !== via && renewed !== 'both')
  )
    return null
  const sent = Math.max(connected, m.start)
  if (link === 'no_phone' && via === 'phone') return { via, sent, delivered: null, known: null }
  const [delay, lag] = input.latency[via]
  const known = link === 'late' && m.state === 'order' ? (m.start >= gap ? gap + 361 : 90) : sent + lag
  return { via, sent, delivered: sent + delay, known }
}

function timing(m: Revision, config: PoolConfig, selection: RollSelection): Timing {
  if (m.state !== 'order') throw new Error('仅首版委托可以起算')
  const receipts = routes.flatMap(via => {
    const r = rollReceipt(m, via, selection)
    return r && (config.channel === via || config.channel === 'both') ? [r] : []
  })
  if (!config.wait) return { at: 0, via: 'source', reason: 'ready' }
  let best: Timing = { at: null, via: null, reason: receipts.length ? 'unknown' : 'no_notice' }
  for (const { known, delivered, via } of receipts) {
    if (known === null || delivered === null) continue
    const at = Math.max(delivered + config.wait * 60, known) - m.start
    if (best.at === null || best.at > at)
      best = { via, at, reason: at < (m.start === 0 ? 90 : 361) ? 'ready' : 'expired' }
  }
  return best
}

function opening(config: PoolConfig) {
  const before = sharedBook(config).rows.at(-2)!
  const { money, stocks } = before
  if (
    before.at >= 19440 ||
    money[1] ||
    money[0] !== money[2] ||
    before.remaining.some(Boolean) ||
    stocks.some(([total, today, frozen, free]) => frozen || total - today !== free)
  )
    throw new Error('原账户没有完成释放')
  return {
    cash: money[0],
    past_fees: money[3],
    original: stocks.map(s => s[0]),
    added: stocks.map(s => s[1]),
  }
}

function leg(sell: boolean, start: number, n: number, requested: number, decision: Timing): Leg {
  const at = decision.at,
    limit = sell ? 990 : 1010,
    stop = sell ? 1500 : 135
  const p: Leg = {
    decision,
    result: decision.reason,
    requested,
    filled: 0,
    pending: 0,
    released: 0,
    gross: 0,
    fees: 0,
    cash: start,
    position: n,
    sellable: sell ? n : 0,
    ticks: [],
    ledger: [],
  }
  if (decision.reason !== 'ready' || at === null) return p
  if (sell && n < requested) return { ...p, result: 'insufficient_sellable' }
  if (!sell && start < requested * limit + fees(requested * limit, false))
    return { ...p, result: 'insufficient_cash' }
  function log(when: number, why: string) {
    const left = requested - p.filled - p.released
    const reserve = left * limit
    const frozen = sell ? 0 : reserve + fees(p.gross + reserve, false) - p.fees
    const locked = sell ? left : 0
    if (
      left < 0 ||
      p.cash < frozen ||
      frozen < 0 ||
      p.sellable < locked ||
      p.cash !== start + (sell ? p.gross : -p.gross) - p.fees
    )
      throw new Error('余额或冻结不符')
    p.ledger.push([when, why, p.cash, frozen, p.sellable - locked, locked, left])
  }
  log(at, 'reserved')
  const seen = new Map<number, number[]>()
  const tape = sell ? input.sells : input.buys
  let previous = -1
  for (const row of tape) {
    const [id, event, known, quoted, volume] = row
    const when = Math.max(known, at)
    if (seen.has(id)) {
      if (seen.get(id)!.some((value, i) => value !== row[i])) throw new Error('同编号增量冲突')
      log(when, 'duplicate')
      continue
    }
    if (known < previous || event >= known || known - event > 5) throw new Error('不符合固定证据顺序')
    seen.set(id, row)
    previous = known
    if (known >= stop) {
      p.released = requested - p.filled
      log(stop, 'released')
      log(when, 'expired')
      continue
    }
    if (event <= at) {
      log(when, 'not_after_activation')
      continue
    }
    const price = quoted + (sell ? -1 : 1)
    if (price < 900 || price > 1100 || (sell ? price < limit : price > limit))
      throw new Error('价格超出登记范围')
    const amount = Math.min(requested - p.filled, 100 * Math.floor(volume / 1000))
    if (!amount) {
      log(when, 'complete')
      continue
    }
    const next = p.gross + amount * price
    const cost = fees(next, sell) - p.fees
    p.ticks.push([known, amount, price, cost])
    p.filled += amount
    p.gross = next
    p.fees += cost
    p.cash += amount * price * (sell ? 1 : -1) - cost
    p.position += amount * (sell ? -1 : 1)
    if (sell) p.sellable -= amount
    if (!sell && when >= 90) p.pending += amount
    log(when, 'filled')
  }
  if (previous !== stop || p.filled + p.released !== requested) throw new Error('固定样例未结清')
  p.result = !p.released ? 'complete' : p.filled ? 'partial' : 'unfilled'
  return p
}

function walk(before: ReturnType<typeof opening>, capital: number, buy: Timing, sell: Timing) {
  const first = leg(false, before.cash, 0, quantity(capital * 5, 1010), buy)
  if (
    first.sellable ||
    Date.parse(input.sell) - Date.parse(input.start) !== gap * 1000 ||
    gap !== 326160
  )
    throw new Error('结转时点不符')
  const overnight = [...before.original, first.position]
  const second = leg(true, first.cash, first.position, 200, sell)
  return {
    opening: before,
    first,
    overnight,
    second,
    contribution: second.cash + second.position * 1000 - before.cash,
    paid: first.fees + second.fees,
  }
}

function notices(part: Leg, buy: boolean) {
  const base = buy ? 0 : gap
  const current: Revision[] = []
  const start = buy ? 0 : 400
  function emit(at: number, end: number, state: Revision['state']) {
    const fills = part.ticks.filter(f => f[0] <= at)
    const shares = fills.reduce((n, f) => n + f[1], 0)
    const total = fills.reduce((n, f) => n + f[1] * f[2], 0)
    const released = state === 'cancelled' ? part.requested - shares : 0
    const position = start + (buy ? shares : -shares)
    const prior = current.at(-1)?.position ?? start
    const change =
      prior === position
        ? 'unchanged'
        : prior === 0
          ? 'open'
          : position === 0
            ? 'close'
            : prior < position
              ? 'increase'
              : 'decrease'
    if (at >= end || (current.at(-1)?.until ?? base) > base + at) throw new Error('版本交接重叠')
    current.push({
      key: (buy ? 'E1.' : 'E2.') + (current.length + 1),
      start: base + at,
      until: base + end,
      state,
      used: fills.length,
      shares,
      average4: shares ? Math.floor((total * 100 + shares / 2) / shares) : null,
      remaining: part.requested - shares - released,
      released,
      position,
      change,
    })
  }
  const first = part.ticks[0][0],
    final = part.ticks.at(-1)![0]
  const flush = first + 30
  emit(0, first, 'order')
  emit(flush, part.ticks.find(f => f[0] > flush)![0], 'batch')
  if (buy) {
    emit(90, final, 'cancelling')
    emit(135, 360, part.released ? 'cancelled' : 'finished')
  } else emit(final, 1500, 'filled')
  return current
}

export type DayPair = ReturnType<typeof walk>
export function overnight(config: PoolConfig) {
  const prior = opening(config)
  const immediate: Timing = { reason: 'ready', via: 'source', at: 0 }
  const original = config.wait ? opening({ ...config, wait: 0, channel: 'both' }) : prior
  const source = walk(original, config.capital, immediate, immediate)
  const messages = [...notices(source.first, true), ...notices(source.second, false)]
  function path(selection: RollSelection) {
    const buy = timing(messages[0], config, selection)
    const sell = timing(messages[4], config, selection)
    return config.wait ? walk(prior, config.capital, buy, sell) : source
  }
  return { messages, source, path }
}
