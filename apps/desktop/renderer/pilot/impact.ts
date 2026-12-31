import trace from '../../../../docs/evidence/p2/impact.json'

// Fixed fixture only. The archive is read-only. The rehearsal accepts a row
// number and a purpose, never an account, script, executable string or price.
type Purpose = 'research' | 'trial'
export type Intent =
  | { kind: 'queue'; index: number; purpose: Purpose }
  | { kind: 'run'; sequence: number }
  | { kind: 'stop' }
type Request = { index: number; purpose: Purpose; sequence: number }
export interface ImpactTrial {
  count: number
  pending?: Request
  completed?: Request & { estimate: number }
  stopped: boolean
  cancelled?: number
}

export function checkedEstimate(index: number) {
  if (!Number.isSafeInteger(index) || index < 0 || index >= trace.rows.length) return null
  const { view } = trace.rows[index]
  if (
    view.at_limit ||
    view.halted ||
    view.minute_volume <= 0 ||
    view.size <= 0 ||
    view.size * 5 > view.minute_volume
  )
    return null
  return Math.ceil((view.size * 400) / view.minute_volume) + view.half_spread + (view.small ? 34 : 0)
}

export function advance(current: ImpactTrial, intent: Intent): ImpactTrial {
  if (current.stopped) return current
  if (intent.kind === 'stop')
    return { count: current.count, stopped: true, cancelled: current.pending?.sequence }
  if (intent.kind === 'queue') {
    if (
      current.pending ||
      current.count >= 64 ||
      (intent.purpose !== 'research' && intent.purpose !== 'trial') ||
      checkedEstimate(intent.index) === null
    )
      return current
    const sequence = current.count + 1
    return {
      count: sequence,
      pending: { index: intent.index, purpose: intent.purpose, sequence },
      stopped: false,
    }
  }
  const task = current.pending
  if (intent.kind !== 'run' || !task || task.sequence !== intent.sequence) return current
  const estimate = checkedEstimate(task.index)
  if (
    estimate === null ||
    estimate !== trace.rows[task.index].fixed ||
    estimate !== trace.rows[task.index].replay ||
    Math.abs(trace.rows[task.index].independent - estimate) > 4 ||
    Math.abs(trace.rows[task.index].actual - estimate) > 20 ||
    trace.fixed !== 14 ||
    trace.cases.length !== 14 ||
    trace.cases.some(t => !t['1.1'].passed) ||
    !trace.scope.includes(task.purpose)
  )
    return { count: current.count, stopped: true, cancelled: task.sequence }
  return { count: current.count, completed: { ...task, estimate }, stopped: false }
}
