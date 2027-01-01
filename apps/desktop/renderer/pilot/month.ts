// Built-in synthetic illustration, loaded with the monthly view only. No command bridge.
import archived from '../../../../docs/evidence/p2/journey.json'
import { printTiming } from './printTiming'

export const waits = [
  ['0', '原账户'],
  ['1', '1 分钟'],
  ['5', '5 分钟'],
  ['15', '15 分钟'],
  ['30', '30 分钟'],
] as const
export type Wait = (typeof waits)[number][0]

type Entry = (typeof archived.paper)[number]

function dayEntry(day: number, stage: 'print' | 'release' | 'mark'): Entry {
  const records = archived.paper.filter(r => r.day === day && r.stage === stage)
  if (records.length !== 1) throw Error('模拟月缺少记录')
  return records[0]!
}

function account(row: Entry, wait: Wait) {
  const values = row.accounts.filter(a => a.minutes === Number(wait))
  if (values.length !== 1) throw Error('模拟账户无法匹配')
  return values[0]!
}

function close(row: Entry, wait: Wait) {
  const data = account(row, wait)
  if (!('navFen' in data) || data.navFen == null || data.totalCostFen == null)
    throw Error('模拟账户缺少估值')
  if (
    (data.shares && row.markFen == null) ||
    data.cashFen + data.shares * (row.markFen ?? 0) !== data.navFen
  )
    throw Error('模拟账户结算不一致')
  return {
    cash: data.cashFen,
    shares: data.shares,
    sellable: data.sellable,
    cost: data.totalCostFen,
    net: data.navFen,
  }
}

function leg(day: 9 | 10, wait: Wait) {
  const print = dayEntry(day, 'print')
  const release = dayEntry(day, 'release')
  const tick = account(print, wait)
  const final = account(release, wait)
  if (
    !('filled' in tick) ||
    !('filled' in final) ||
    tick.filled == null ||
    final.filled !== tick.filled ||
    final.startSeconds == null ||
    final.status == null ||
    final.cancelled == null ||
    tick.frozenShares == null ||
    final.frozenShares !== 0 ||
    final.costFen == null
  )
    throw Error('模拟委托记录不完整')
  // Use only the original plan version known at the eligible print. A receipt
  // for a later correction cannot change the start of an earlier decision.
  const version = day === 9 ? 'M9.1' : 'M10.1'
  const attempts = archived.notifications[version]
  const origin = Date.parse(print.at.slice(0, 10) + 'T09:30:00+08:00') / 1000
  const at = Date.parse(print.at) / 1000
  const eligible = attempts.flatMap(a => {
    if (a.state !== 'confirmed' || a.received == null || a.observed == null) return []
    return [{ channel: a.channel, delivered: a.received - origin, known: a.observed - origin }]
  })
  const timing = printTiming(eligible, Number(wait), at - origin)
  const first = [...timing.gates].sort((a, b) => a.delivered - b.delivered)[0]
  if (
    !first ||
    tick.startSeconds !== timing.start ||
    final.startSeconds !== timing.start ||
    (final.filled > 0 && !timing.before)
  )
    throw Error('提醒起点与模拟记录不一致')
  return {
    day,
    version,
    date: print.at.slice(5, 10),
    start: final.startSeconds,
    print: at - origin,
    until: Date.parse(release.at) / 1000 - origin,
    earliest: { channel: first.channel, sec: first.delivered },
    sources: timing.sources,
    status: final.status,
    filled: final.filled,
    cancelled: final.cancelled,
    price: final.priceFen,
    frozen: tick.frozenShares,
    cost: final.costFen,
    attempts: attempts.map(a => ({
      channel: a.channel,
      number: a.number,
      state: a.state,
      at: a.received == null ? null : a.received - origin,
    })),
  }
}

export function month(wait: Wait) {
  const days = Array.from({ length: 20 }, (_, i) => {
    const row = dayEntry(i + 1, 'mark')
    const base = close(row, '0'),
      current = close(row, wait)
    return {
      day: i + 1,
      date: row.at.slice(0, 10),
      price: row.markFen ?? null,
      base,
      current,
      delta: current.net - base.net,
    }
  })
  return { days, buy: leg(9, wait), sell: leg(10, wait) }
}

export type MonthData = ReturnType<typeof month>
export const research = archived.committee
export const initial = close(dayEntry(1, 'mark'), '0').net
export const source = archived.basis

export function clock(elapsed: number) {
  // This fixture starts at 09:30 Shanghai. Keep its seconds on every host.
  const total = 9 * 3600 + 30 * 60 + elapsed
  return [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60]
    .map(n => String(n).padStart(2, '0'))
    .join(':')
}

const amount = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export function yuan(fen: number, signed = false) {
  return (fen < 0 ? '−' : signed && fen > 0 ? '+' : '') + amount.format(Math.abs(fen) / 100)
}
