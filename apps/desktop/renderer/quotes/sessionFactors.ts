import {
  aShareSymbol,
  cumulativeFactor,
  tableDate,
  type SessionTable,
  type SessionFactorTable,
  type SessionStock,
} from '@stock/contracts'
import { ratioResult } from './dayReferenceReview'
import { follows, reference, type Shift } from './sessionShift'
import type { Row } from './sessionRows'

export const origins = ['same', 'changed', 'missing'] as const
export const ratios = ['same', 'rounds', 'apart', 'missing'] as const
export const coverage = ['both', 'noBefore', 'noDay', 'neither'] as const
export type Origin = (typeof origins)[number]
export type Ratio = (typeof ratios)[number]
export type Availability = (typeof coverage)[number]
export type Bucket = `${Origin}-${Ratio}` | Availability | 'changedFactor' | 'redirected' | 'all'
export const originText = { same: '参考同前收', changed: '参考异于前收', missing: '缺少参考' }
export const ratioText = { same: '精确相同', rounds: '取整后相同', apart: '仍不同', missing: '待核' }
export const availableText = {
  both: '两日都有',
  noBefore: '仅缺前日',
  noDay: '仅缺当日',
  neither: '两日都缺',
  changedFactor: '因子有变化',
  redirected: '改用前收会改判',
  all: '共同代码',
}

export function factorLabel(b: Bucket) {
  if (Object.hasOwn(availableText, b)) return availableText[b as keyof typeof availableText]
  const [left, right] = b.split('-')
  return originText[left as Origin] + ' · ' + ratioText[right as Ratio]
}

export function verifiedFactors(t: SessionFactorTable, date: string, earliest: number) {
  if (
    t.source !== 'moneytree' ||
    t.date !== date ||
    !tableDate(date, t.requestedAt) ||
    !tableDate(date, t.checkedAt) ||
    !Number.isSafeInteger(earliest) ||
    !Number.isSafeInteger(t.receivedAt) ||
    t.requestedAt < earliest ||
    t.receivedAt < t.requestedAt ||
    t.checkedAt < t.receivedAt ||
    ![t.outside, t.badFactor].every(n => Number.isSafeInteger(n) && n >= 0) ||
    !t.entries.length ||
    t.total > 20000 ||
    t.entries.length + t.badFactor + t.outside !== t.total
  )
    return false
  const seen = new Set<string>()
  for (const { symbol, factor } of t.entries) {
    if (aShareSymbol(symbol) !== symbol || seen.has(symbol) || !cumulativeFactor(factor)) return false
    seen.add(symbol)
  }
  return true
}
function padded(x: string) {
  const [a, b = ''] = x.split('.')
  return BigInt(a + b.padEnd(12, '0'))
}

export function factorLine(prev: SessionStock, today: SessionStock, first?: string, last?: string) {
  if (prev.symbol !== today.symbol) throw Error('两日代码不一致')
  const { mark, redirected } = reference(prev, today)
  const has: Availability = first ? (last ? 'both' : 'noDay') : last ? 'noBefore' : 'neither'
  let adjusted: number | null = null,
    changed = false
  let ratio: Ratio = 'missing'
  if (first !== undefined && last !== undefined) {
    // Quote history uses ten-thousandths of a yuan. Table prices are integer fen.
    const test = ratioResult(
      today.priorFen === null ? null : today.priorFen * 100,
      prev.closeFen * 100,
      first,
      last,
    )
    changed = padded(first) !== padded(last)
    if (test.adjusted !== null) {
      adjusted = test.adjusted / 100
      ratio = test.ratio
    }
  }
  return {
    mark,
    redirected,
    has,
    changed,
    ratio,
    adjusted,
    first,
    last,
    close: prev.closeFen,
    prior: today.priorFen,
  }
}
export type Evidence = ReturnType<typeof factorLine>

// Build the cross-products once for a verified four-table set. Local market,
// search and sorting changes only subset these rows, never query again.
export function verifyPair(
  before: SessionTable,
  day: SessionTable,
  dayFactors: SessionFactorTable,
  beforeFactors: SessionFactorTable,
) {
  if (
    !follows(before, day) ||
    !verifiedFactors(dayFactors, day.date, before.checkedAt) ||
    !verifiedFactors(beforeFactors, before.date, dayFactors.checkedAt)
  )
    return null
  const prev = new Map(before.entries.map(r => [r.symbol, r]))
  const earlier = new Map(beforeFactors.entries.map(r => [r.symbol, r.factor]))
  const later = new Map(dayFactors.entries.map(r => [r.symbol, r.factor]))
  const result = new Map<string, Evidence>()
  for (const r of day.entries) {
    const p = prev.get(r.symbol)
    if (p) result.set(r.symbol, factorLine(p, r, earlier.get(r.symbol), later.get(r.symbol)))
  }
  return result
}

export function factorCounts(s: Shift, checks: Map<string, Evidence>) {
  const groups = new Map<Bucket, Row[]>()
  function add(k: Bucket, row: Row) {
    const list = groups.get(k)
    if (list) list.push(row)
    else groups.set(k, [row])
  }
  const shared = s.select('shared')
  for (const r of shared) {
    const x = checks.get(r.entry.symbol)
    if (!x) return null
    add(x.has, r)
    add(`${x.mark}-${x.ratio}`, r)
    if (x.changed) add('changedFactor', r)
    if (x.redirected) add('redirected', r)
  }
  const select = (b: Bucket) => (b === 'all' ? shared : (groups.get(b) ?? []))
  return { select, checks }
}
export type FactorCounts = NonNullable<ReturnType<typeof factorCounts>>
