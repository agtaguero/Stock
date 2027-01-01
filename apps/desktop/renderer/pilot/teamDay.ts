// One fixed synthetic day. Only the two OpenAI windows and the internal E grant vary.
export const grants = [0, 1, 9, 10, 11, 35] as const
const tasks = [
  [11, 0, 0, 2, '总监'],
  [10, 4, 2, 1, 'D 队反方'],
  [4, 2, 0, 2, 'B 队'],
  [5, 1, 0, 2, 'A 队'],
  [6, 3, 1, 2, 'C 队'],
  [2, 4, 0, 2, 'D 队'],
] as const
type Denial = 'day_unassigned' | 'day_limit' | 'cap'

export function reserveDay(grant: number, short: number, week: number) {
  if (
    !grants.some(n => n === grant) ||
    ![short, week].every(n => Number.isInteger(n) && n >= 0 && n <= 20)
  )
    throw new RangeError('请选择列出的分配和窗口')
  const available = [10, 15, 15, 15, 10, grant]
  const capacity = Math.min(short, week)
  const pending = [0, 0, 0]
  const winners: number[] = []
  const refusals: Partial<Record<Denial, number>> = {}
  const pass = (n: number, owner: number, route: number, cost: number) => {
    const reason: Denial | null = !available[owner]
      ? grant
        ? 'day_limit'
        : 'day_unassigned'
      : pending[route] + cost > (route === 0 ? capacity : 12)
        ? 'cap'
        : null
    if (reason) refusals[reason] = (refusals[reason] ?? 0) + 1
    else {
      winners.push(n)
      available[owner]--
      pending[route] += cost
    }
    return reason
  }
  const standard = tasks.map(([n, owner, route, cost, name]) => ({
    name,
    route,
    cost,
    reason: pass(n, owner, route, cost),
  }))
  const extra = Array.from({ length: 12 }, (_, i) => pass(21 + i, 5, 0, 1))
  const placed = grant - available[5]
  return {
    standard,
    extra,
    placed,
    record: { grant, capacity, winners, free: 35 - grant, available, pending, refusals },
  }
}
