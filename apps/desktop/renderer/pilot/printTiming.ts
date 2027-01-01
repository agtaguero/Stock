// Fixed M1 fixture. Inputs are elapsed Shanghai seconds from 09:30 in one order revision.
export type Evidence = { channel: string; delivered: number; known: number }
type Gate = Evidence & { waited: number; ready: number }

export function printTiming(rows: Evidence[], minutes: number, tick: number) {
  if (![0, 1, 5, 15, 30].includes(minutes) || !Number.isSafeInteger(tick) || tick < 0)
    throw Error('模拟时点错误')
  const seen = new Set<string>()
  const gates: Gate[] = []
  for (const row of rows) {
    const { channel, delivered, known } = row
    if (
      !['phone', 'email'].includes(channel) ||
      seen.has(channel) ||
      !Number.isSafeInteger(delivered) ||
      !Number.isSafeInteger(known) ||
      delivered < 0 ||
      known < delivered
    )
      throw Error('同版送达凭证冲突')
    seen.add(channel)
    if (known > tick) continue
    const waited = delivered + minutes * 60
    gates.push({ ...row, waited, ready: Math.max(waited, known) })
  }
  const start = minutes === 0 ? 0 : gates.length ? Math.min(...gates.map(g => g.ready)) : null
  const sources = minutes === 0 ? [] : gates.filter(g => g.ready === start)
  return { start, gates, sources, before: start !== null && start < tick }
}

export const phoneSteps = [
  ['74', '前一秒'],
  ['75', '同一秒'],
  ['76', '后一秒'],
] as const
export const mailSteps = [
  ['absent', '仅受理'],
  ['early', '13 秒送达'],
  ['same', '15 秒送达'],
  ['regular', '40 秒送达'],
] as const
export type Phone = (typeof phoneSteps)[number][0]
export type Mail = (typeof mailSteps)[number][0]
export const tick = 75

export function trial(phone: Phone, mail: Mail) {
  const cells: Evidence[] = [{ channel: 'phone', delivered: 10, known: Number(phone) }]
  if (mail !== 'absent')
    cells.push({
      channel: 'email',
      delivered: mail === 'early' ? 13 : mail === 'same' ? 15 : 40,
      known: mail === 'regular' ? 41 : 40,
    })
  const outcome = printTiming(cells, 1, tick)
  return { ...outcome, cells }
}
