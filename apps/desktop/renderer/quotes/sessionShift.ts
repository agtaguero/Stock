import { tableDate, type SessionStock, type SessionTable } from '@stock/contracts'
import { nearby, planned } from './sessionPlan'
import { rowCounts, rowDirection, type Row } from './sessionRows'

export const moves = ['up', 'flat', 'down', 'unknown'] as const
export type Move = (typeof moves)[number]
export const labels = { up: '上涨', flat: '平盘', down: '下跌', unknown: '待核' }
type Mark = 'same' | 'changed' | 'missing'
type Cell = `${Move}-${Move}`
export type Subset = 'shared' | 'onlyAfter' | 'redirected' | Mark | Cell
export const names = {
  shared: '两日都有',
  onlyAfter: '仅当日',
  same: '参考与前收相同',
  changed: '参考与前收不同',
  missing: '缺当日参考',
  redirected: '换前收会改变方向',
}
export function groupName(group: Subset) {
  if (Object.hasOwn(names, group)) return names[group as keyof typeof names]
  const [i, j] = group.split('-') as Move[]
  return labels[i] + ' → ' + labels[j]
}

// Keep each day's own reference. Substituting the prior close is a separate,
// counterfactual comparison. Neither the original row nor its direction changes.
export function reference(before: SessionStock, after: SessionStock) {
  const mark: Mark =
    after.priorFen === null ? 'missing' : after.priorFen === before.closeFen ? 'same' : 'changed'
  const alternative = rowDirection({ ...after, priorFen: before.closeFen })
  const redirected = mark === 'changed' && rowDirection(after) !== alternative
  return { mark, alternative, redirected } as const
}

export function previousSession(day: string) {
  return planned(day) ? nearby(day, -1) : null
}

export function verified(table: SessionTable) {
  return (
    table.source === 'moneytree' &&
    tableDate(table.date, table.requestedAt) &&
    tableDate(table.date, table.checkedAt) &&
    Number.isSafeInteger(table.receivedAt) &&
    table.requestedAt <= table.receivedAt &&
    table.receivedAt <= table.checkedAt &&
    table.entries.length > 0 &&
    [table.outside, table.badPrice, table.badActivity].every(n => Number.isSafeInteger(n) && n >= 0) &&
    table.entries.length + table.outside + table.badPrice + table.badActivity === table.total &&
    table.total <= 20000 &&
    new Set(table.entries.map(row => row.symbol)).size === table.entries.length
  )
}

export function follows(before: SessionTable, after: SessionTable) {
  return (
    verified(before) &&
    verified(after) &&
    previousSession(after.date) === before.date &&
    before.requestedAt >= after.checkedAt
  )
}

// Input is the same market, pin and search scope on BOTH days, before any
// drill-down. Keep the ordering of the newly selected day for the results.
export function directions(before: Row[], after: Row[]) {
  const prior = new Map(before.map(r => [r.entry.symbol, r]))
  const current = new Set(after.map(r => r.entry.symbol))
  if (prior.size !== before.length || current.size !== after.length) return null
  const onlyBefore = before.filter(r => !current.has(r.entry.symbol))
  const cells = new Map<Cell, Row[]>()
  const groups: Record<keyof typeof names, Row[]> = {
    shared: [],
    onlyAfter: [],
    same: [],
    changed: [],
    missing: [],
    redirected: [],
  }
  for (const row of after) {
    const a = prior.get(row.entry.symbol)?.entry
    if (!a) {
      groups.onlyAfter.push(row)
      continue
    }
    groups.shared.push(row)
    const { mark, redirected } = reference(a, row.entry)
    groups[mark].push(row)
    if (redirected) groups.redirected.push(row)
    const key: Cell = `${rowDirection(a)}-${rowDirection(row.entry)}`
    const found = cells.get(key)
    if (found) found.push(row)
    else cells.set(key, [row])
  }
  function select(key: Subset | null): Row[] {
    if (key === null) return after
    if (Object.hasOwn(groups, key)) return groups[key as keyof typeof groups]
    return cells.get(key as Cell) ?? []
  }
  const counts = [before, after, onlyBefore, groups.onlyAfter].map(rowCounts)
  return { prior, onlyBefore, select, counts }
}

export type Shift = NonNullable<ReturnType<typeof directions>>
