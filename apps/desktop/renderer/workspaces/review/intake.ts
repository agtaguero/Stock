import type { Intake, IntakeNote, IntakeTask } from '@stock/contracts'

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
      if (d.topic || d.checks || d.estimateFen) throw Error('暂放记录不符')
      continue
    }
    const topic = topics.get(d.topic ?? '')
    if (
      !topic ||
      topic.company !== n.company ||
      topic.at > d.at ||
      (d.action === 'open' ? topic.trigger !== n.key || !d.checks : d.checks || d.estimateFen)
    )
      throw Error('归入的课题不符')
  }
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
