import evidence from '../../../../docs/evidence/p2/cloud-boundaries.json'

export const timings = {
  early: '23:59:59 · 提前一秒',
  before: '00:00:00 · 先入账',
  after: '00:00:00 · 先接管',
  late: '00:00:03 · 迟到',
  missing: '一直缺失',
} as const
export const policies = {
  valid: '各岗许可有效',
  revoked: '00:00:01 · B 研究撤权',
  expired: '00:00:02 · D 反方到期',
  stopped: '00:00:01 · 全部停止',
} as const
export const posts = [
  ['B 研究', 'OpenAI'],
  ['B 反证', 'DeepSeek'],
  ['D 反方', '通义千问'],
] as const
export type Timing = keyof typeof timings
export type Policy = keyof typeof policies
export type Choices = readonly [Timing, Timing, Timing]
export const initial: Choices = ['before', 'after', 'late']
type Balance = (typeof evidence.balances)[number]

function reason(time: Timing, policy: Policy, position: number) {
  const issues = []
  if (time === 'missing') issues.push('计量未到')
  if (time === 'after' || time === 'late') issues.push('接管时缺计量')
  if (policy === 'stopped') issues.push('全部停止')
  if (policy === 'revoked' && position === 0) issues.push('已撤权')
  if (policy === 'expired' && position === 2) issues.push('许可到期')
  return issues.join(' · ') || null
}

function agrees(view: Balance, times: Choices, stage: number) {
  // Check the exported figures against a separate replay of pending items.
  const known = times.map(
    t =>
      t === 'early' || t === 'before' || (stage >= 1 && t === 'after') || (stage === 2 && t === 'late'),
  )
  const seats = known.filter(v => !v).length
  const held = (known[1] ? 0 : 200) + (known[2] ? 0 : 150)
  return (
    view?.pending === seats &&
    view.heldUnits === 2 * seats &&
    view.weekUnits === 9 - 2 * seats &&
    view.decFen === 50 + (known[1] ? 120 : 0) + (known[2] ? 90 : 0) &&
    view.heldFen === held &&
    view.freeFen === 500 - held
  )
}

export function inspect(times: Choices, policy: Policy, archive = evidence) {
  if (
    !Array.isArray(times) ||
    times.length !== 3 ||
    [...times].some(t => typeof t !== 'string' || !Object.hasOwn(timings, t)) ||
    typeof policy !== 'string' ||
    !Object.hasOwn(policies, policy) ||
    archive?.capFen !== 500 ||
    !Array.isArray(archive.cases) ||
    !Array.isArray(archive.balances) ||
    archive.janFen !== 0 ||
    archive.externalRequests !== 0 ||
    archive.localFallback !== false ||
    archive.cDenied !== true ||
    archive.spentFen !== 0 ||
    archive.orders !== 0 ||
    archive.calls?.oldB !== 4 ||
    archive.calls.oldD !== 2 ||
    archive.calls.new !== 0
  )
    return null
  const candidates = archive.cases.filter(
    row => row?.times?.length === 3 && times.every((t, i) => row.times[i] === t),
  )
  if (candidates.length !== 1) return null
  const entry = candidates[0]
  if (!Array.isArray(entry.balances) || !entry.balances.every(Number.isInteger)) return null
  const snapshots = [...entry.balances].map(i => archive.balances[i])
  if (snapshots.length !== 3 || !snapshots.every((view, i) => agrees(view, times, i))) return null
  const issues = times.map((t, i) => reason(t, policy, i))
  const access = entry.access?.[policy]
  if (
    access?.length !== 4 ||
    access[0] !== !issues[0] ||
    access[1] !== !issues[1] ||
    access[2] !== (!issues[0] && !issues[1]) ||
    access[3] !== !issues[2]
  )
    return null
  return {
    snapshots,
    issues,
    manager: access[2],
    independent: access[3],
    remainingHolds: snapshots[2].pending,
    released: snapshots[0].heldFen - snapshots[2].heldFen,
  }
}
