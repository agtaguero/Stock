// Reconstruct B-BG/1 from its fixed clocks, without importing stored backend outcomes.
export const grants = ['off', 'window', 'continue'] as const
export type Grant = (typeof grants)[number]
export const plans = ['M9', 'M10'] as const
export type Plan = (typeof plans)[number]
export const links = ['ready', 'offline', 'pending', 'resynced'] as const
export type Link = (typeof links)[number]
export const channels = ['phone', 'email'] as const
export type Channel = (typeof channels)[number]
export const thresholds = [1499, 1500, 1559, 1560, 5159, 5160] as const
export type Delay = (typeof thresholds)[number]
export const periods = ['first', 'second', 'week'] as const
export const sections = [
  'ordinary',
  'late',
  'correction',
  'report',
  'restart',
  'order',
  'inbox',
  'seconds',
  'pair',
  'retry',
] as const
export const formats = ['phone', 'brief', 'detail'] as const
export type PreviewFormat = (typeof formats)[number]
export type Context = { visible: boolean; phone: Grant; email: Grant; link: Link }
export type Decision = 'off' | 'hidden' | 'offline' | 'sync' | 'identity' | 'detail' | 'sent'

export function decide(c: Context, ch: Channel, detail = false, identity = false): Decision {
  if (c[ch] === 'off') return 'off'
  if (!c.visible && c[ch] === 'window') return 'hidden'
  if (c.link === 'offline') return 'offline'
  if (c.link === 'pending') return 'sync'
  if (detail && !c.visible) return 'detail'
  if (detail && !identity) return 'identity'
  return 'sent'
}

export function summary(c: Context, format: PreviewFormat, identity: boolean) {
  return decide(c, format === 'phone' ? 'phone' : 'email', format === 'detail', identity)
}

export const clock = (s: number) => {
  const start = 9 * 3600 + 30 * 60 + s
  return [Math.floor(start / 3600), Math.floor(start / 60) % 60, start % 60]
    .map(n => String(n).padStart(2, '0'))
    .join(':')
}
const events = [
  { start: 0, end: 1500, name: '委托生效' },
  { start: 1500, end: 5100, name: '委托结束' },
  { start: 1560, end: 5160, name: '更正结束记录' },
] as const
export function reconnect(plan: Plan, delay: Delay) {
  const due = events.filter(v => v.start <= delay)
  return due.map((item, i) => {
    const old = i < due.length - 1
    const expired = item.end <= delay
    // This path was disconnected from the opening. Nobody received an earlier revision.
    const reason = expired ? 'expired' : old ? 'old' : i === 2 ? 'noParent' : 'hand'
    return {
      message: plan + '.' + (i + 1),
      start: item.start,
      name: item.name,
      delay: delay - item.start,
      old,
      expired,
      reason,
    } as const
  })
}
export const proofTimes = [0, 1, 10, 12, 40, 60, 61, 62] as const
export type ProofTime = (typeof proofTimes)[number]
export function evidence(ch: Channel, time: ProofTime) {
  const [arrived, known] = ch === 'phone' ? [10, 12] : [40, 61]
  const confirmed = time >= known
  return {
    state: confirmed ? 'confirmed' : time >= 1 ? 'accepted' : 'unknown',
    accepted: time >= 1 ? 1 : null,
    delivered: confirmed ? arrived : null,
    known: confirmed ? known : null,
    correction: time < 60 ? 'later' : known <= 60 ? 'handed' : 'withheld',
  } as const
}

export const boundaries = [0, 1, 2, 3, 4, 5, 6, 7] as const
export type Boundary = (typeof boundaries)[number]
export function restart(point: Boundary) {
  const action = ['同步', '写入交接', '记录受理', '确认送达'][Math.floor(point / 2)]!
  const saved = ['none', 'queued', 'unknown', 'accepted', 'confirmed'] as const
  const state = saved[Math.floor((point + 1) / 2)]!
  return { stage: action + (point % 2 ? '提交后' : '提交前'), state, first: point < 3 }
}
