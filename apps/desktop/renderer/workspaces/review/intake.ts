import type { Intake, IntakeNote, IntakeTask, TeamRound, TeamPosition } from '@stock/contracts'
import { seconds } from '@stock/charts'

export const labels = { open: '新立题', join: '并入', hold: '暂放', pending: '尚未分派' } as const

export function groups(archive: Intake) {
  const matching = (action: keyof typeof labels) =>
    archive.notes.filter(n => (n.decision?.action ?? 'pending') === action)
  const tasks = (kind: IntakeTask['kind']) => archive.tasks.filter(t => t.kind === kind)
  return {
    starts: matching('open'),
    held: matching('hold'),
    incoming: matching('pending'),
    additions: matching('join'),
    morning: tasks('morning'),
    opened: tasks('open'),
    wakes: tasks('wake'),
  }
}

const time = /^(?:09:[3-5]\d|1[0-6]:[0-5]\d|17:[01]\d):[0-5]\d$|^17:20:00$/
function validClock(value: string, at: string) {
  return typeof value === 'string' && time.test(value) && value <= at
}

function checkAudit({ audit, at, date }: Intake) {
  if (!audit) return
  const { frozen, draw, reported, selected, counts } = audit
  const eligible = counts.reduce((total, g) => total + g.eligible, 0)
  if (
    !frozen.startsWith(date.slice(0, 7) + '-01T') ||
    !validClock(draw, at) ||
    draw < '15:00:00' ||
    (reported !== null && (!validClock(reported, at) || reported < draw)) ||
    counts.length !== 4 ||
    new Set(counts.map(c => c.group)).size !== 4 ||
    new Set(selected.map(r => r.key)).size !== selected.length ||
    selected.length !== Math.min(10, eligible)
  )
    throw Error('抽查范围不符')
  for (const c of counts) {
    if (
      ![c.eligible, c.waiting].every(n => Number.isSafeInteger(n) && n >= 0) ||
      selected.filter(n => n.observation.group === c.group).length > c.eligible
    )
      throw Error('分层数量不符')
  }
  for (const row of selected) {
    const { due, group } = row.observation
    const closed = Date.parse(due + 'T15:00:00+08:00')
    if (
      due > date ||
      !Number.isFinite(closed) ||
      !(Date.parse(row.filed) < closed) ||
      !counts.some(g => g.group === group) ||
      !!reported !== !!row.finding ||
      (row.finding && !['missed', 'kept', 'unknown'].includes(row.finding.state))
    )
      throw Error('未到复核时刻或结果不符')
  }
}

function checkPosition(row: TeamPosition, r: TeamRound, at: string) {
  const { team, status, manager, channel, submitted, late, view, rule, challenge } = row
  const opened = r.deadline <= at
  const absent = status === 'absent'
  if (
    !['sealed', 'writing', 'published', 'missed', 'absent'].includes(status) ||
    (team === 'D' && !absent) ||
    (!absent && opened !== ['published', 'missed'].includes(status)) ||
    (submitted === null
      ? ['sealed', 'published'].includes(status)
      : !['sealed', 'published'].includes(status) ||
        !validClock(submitted, at) ||
        submitted < r.frozen ||
        submitted >= r.deadline) ||
    (late !== null && (status !== 'missed' || !validClock(late, at) || late < r.deadline))
  )
    throw Error('经理回执时刻不符')
  if (opened && !absent) {
    if (
      !manager ||
      !new RegExp('^' + team + '-[1-9][0-9]*$').test(manager) ||
      (team === 'C' ? channel !== 'deepseek' && channel !== 'qwen' : channel !== 'openai')
    )
      throw Error('经理任期或通道不符')
  } else if (manager !== null || channel !== null) throw Error('提前披露经理')
  if (status === 'published') {
    if (
      !challenge ||
      !submitted ||
      !validClock(challenge.at, submitted) ||
      challenge.at < r.frozen ||
      challenge.channel !== (team === 'C' ? 'qwen' : 'deepseek')
    )
      throw Error('未核实独立反证')
    if (
      !view ||
      !['observe', 'test', 'raise', 'object'].includes(view.stance) ||
      ![
        view.intent,
        view.basis,
        view.counter,
        view.nextReview,
        view.invalidated,
        view.evidence,
        view.horizon,
      ].every(t => typeof t === 'string' && t.trim())
    )
      throw Error('研究意见不完整')
    if (view.stance === 'raise') {
      const value = view.requestedBp
      if (
        value === null ||
        !Number.isInteger(value) ||
        value < 1 ||
        value > 10000 ||
        (rule === null
          ? r.memos.length > 0
          : !submitted ||
            !validClock(rule.at, at) ||
            rule.at < submitted ||
            rule.at >= r.deadline ||
            rule.limitBp !== 1200 ||
            rule.excessBp !== Math.max(0, value - rule.limitBp))
      )
        throw Error('机构权重或冻结的单只规则不符')
    } else if (view.requestedBp !== null || rule !== null) throw Error('意向不能作为机构权重')
  } else if (view !== null || rule !== null || challenge !== null) throw Error('尚无权拆开意见')
}

function checkRounds({ rounds, at, tasks }: Intake) {
  if (new Set(rounds.map(r => r.topic)).size !== rounds.length) throw Error('重复比较')
  for (const r of rounds) {
    if (
      !tasks.some(t => t.key === r.topic && t.at <= r.frozen) ||
      !validClock(r.frozen, at) ||
      !validClock(r.deadline, '17:20:00') ||
      seconds(r.deadline) - seconds(r.frozen) !== 28 * 60 ||
      r.positions.length !== 4 ||
      r.positions.some((s, i) => s.team !== 'ABCD'[i]) ||
      r.positions.every(s => s.status === 'absent')
    )
      throw Error('比较范围不符')
    for (const row of r.positions) checkPosition(row, r, at)
    let previous = r.deadline
    for (const [index, memo] of r.memos.entries()) {
      if (
        memo.kind !== (index ? 'discussion' : 'director') ||
        !validClock(memo.at, at) ||
        memo.at < previous ||
        !memo.message.trim()
      )
        throw Error('总监和讨论须在拆开之后依序登记')
      previous = memo.at
    }
  }
}

export function checkedIntake(data: Intake, at: string) {
  if (
    data.source !== 'fixture' ||
    data.date !== '2026-12-29' ||
    data.at !== at ||
    !validClock(at, at) ||
    data.notes.length > 31 ||
    data.tasks.length > 12
  )
    throw Error('演示范围不符')
  const topics = new Map(data.tasks.map(t => [t.key, t]))
  const notes = new Map(data.notes.map(n => [n.key, n]))
  if (notes.size !== data.notes.length || topics.size !== data.tasks.length) throw Error('记录重复')
  for (const t of data.tasks) {
    if (!validClock(t.at, at) || !['morning', 'open', 'wake'].includes(t.kind)) throw Error('排期不符')
    if (t.kind === 'morning') {
      if (t.trigger || t.previous) throw Error('早间排期不符')
      continue
    }
    const d = notes.get(t.trigger ?? '')?.decision
    if (
      !d ||
      d.topic !== t.key ||
      d.at !== t.at ||
      (t.kind === 'wake' ? !t.previous || d.action !== 'join' : d.action !== 'open' || t.previous)
    )
      throw Error('派工不符')
  }
  for (const n of data.notes) {
    const d = n.decision
    if (!validClock(n.received, at) || !validClock(n.happened, n.received)) throw Error('收到时刻不符')
    if (!d) continue
    if (!validClock(d.at, at) || d.at < n.received || !['open', 'join', 'hold'].includes(d.action))
      throw Error('判定不符')
    if (d.action === 'hold') {
      if (d.topic || d.checks || d.estimateFen || !d.observation || d.observation.due < data.date)
        throw Error('暂放记录不符')
      continue
    }
    if (d.observation) throw Error('课题状态冲突')
    const topic = topics.get(d.topic ?? '')
    if (
      !topic ||
      topic.company !== n.company ||
      topic.at > d.at ||
      (d.action === 'open' ? topic.trigger !== n.key || !d.checks : d.checks || d.estimateFen)
    )
      throw Error('归入的课题不符')
  }
  checkAudit(data)
  checkRounds(data)
  return {
    ...data,
    notes: data.notes
      .slice()
      .sort((a, b) => a.received.localeCompare(b.received) || a.key.localeCompare(b.key)),
  }
}

export function forTopic(notes: IntakeNote[], topic: IntakeTask) {
  return notes.filter(n => n.decision?.topic === topic.key && n.decision.action === 'join')
}
