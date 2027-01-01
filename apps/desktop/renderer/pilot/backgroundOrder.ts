// Recompute B-TEST separately from the Python worker. No device or network access.
import { type Channel, type Grant, channels } from './backgroundLedger'
import { printTiming, type Evidence } from './printTiming'

export const examples = ['both', 'retry', 'lost', 'late', 'refused', 'custom', 'link'] as const
export const methods = ['both', 'phone', 'email'] as const
export const minutes = [1, 5, 15, 30] as const
export const moments = [-60, -1, 0, 959, 960, 962, 963, 1499, 1500, 1559, 1560, 5160] as const
const proof = [74, 75, 76, 100, 1499, 1500, 'none'] as const
export const phoneTimes = [10, ...proof] as const
export const emailTimes = [40, ...proof] as const
export type Mode = (typeof examples)[number]
export type Selection = (typeof methods)[number]
export type Mark = (typeof phoneTimes)[number] | (typeof emailTimes)[number]
export type Limit = 1300 | 1400

export function resume(cap: Limit, at: (typeof moments)[number], p: Grant, e: Grant) {
  const stage =
    at < 0
      ? 'B1-P1'
      : cap === 1300
        ? at < 3600
          ? 'B1-R1'
          : null
        : at < 960
          ? 'B1-O1'
          : at < 963
            ? null
            : at < 1500
              ? 'B1-F2'
              : at < 1560
                ? 'B1-C1'
                : null
  const phone = p === 'continue' ? stage : null
  const email = e === 'continue' ? stage : null
  return { stage, phone, email } as const
}

export function timing(kind: Mode, phone: Mark, email: Mark) {
  if (!phoneTimes.some(v => v === phone) || !emailTimes.some(v => v === email))
    throw new Error('获证时刻未登记')
  const stamps: Evidence[] = []
  if (kind !== 'refused' && kind !== 'lost' && kind !== 'link') {
    const p = kind === 'custom' ? phone : kind === 'late' ? 100 : 10
    const m = kind === 'custom' ? email : kind === 'retry' ? 100 : 40
    if (p !== 'none') stamps.push({ channel: 'phone', delivered: 10, known: p })
    if (m !== 'none') stamps.push({ channel: 'email', delivered: kind === 'retry' ? 100 : 40, known: m })
  }
  return stamps
}

export const tape = [
  [1, 1, 2040, true],
  [69, 71, 2030, true],
  [70, 71, 2020, true],
  [71, 71, 2010, false],
  [72, 72, 2051, true],
  [75, 75, 2045, true],
  [311, 311, 2036, true],
  [911, 911, 2048, true],
  [1499, 1500, 2000, true],
  [1811, 1811, 2010, true],
] as const

export function quote(stamps: Evidence[], method: Selection, wait: number) {
  const used = stamps.filter(s => method === 'both' || method === s.channel)
  const { start, sources } = printTiming(used, wait, 1600)
  const found =
    start === null || start >= 1500
      ? undefined
      : tape.find(
          ([event, available, ask, open]) => open && event > start && available < 1500 && ask <= 2050,
        )
  const label =
    start === null ? '送达未证实' : start >= 1500 ? '计划已失效' : found ? '候选报价' : '无合格报价'
  return {
    start,
    at: found?.[1] ?? null,
    price: found?.[2] ?? null,
    label,
    via: sources.map(s => s.channel),
  }
}

export function orders(kind: Mode, ch: Channel, stamps: Evidence[]) {
  const proof = stamps.find(s => s.channel === ch)
  if (kind === 'refused' || kind === 'link') return []
  const last = proof ? 'confirmed' : kind === 'lost' ? 'unknown' : 'accepted'
  return kind === 'retry' && ch === 'email'
    ? [
        [ch, 1, 'failed'],
        [ch, 2, last],
      ]
    : [[ch, 1, last]]
}

export function inbox(kind: Mode, ch: Channel, stamps: Evidence[]) {
  const lag = ch === 'phone' ? 10 : 40
  const entries = (
    event: string,
    parent: string | null,
    t: number,
    filled = 0,
    cancelled = 0,
    remaining = 0,
    revision = 1,
  ) => ({
    event,
    parent,
    revision,
    filled,
    cancelled,
    remaining,
    average_fen: filled ? (300 * 2040 + 400 * 2047) / 700 : null,
    known: t,
    obsolete: event !== 'B1-C1-R2' && event !== 'B1-R1',
  })
  if (kind === 'link') return []
  const out = [entries('B1-P1', null, lag - 60)]
  if (kind === 'refused') return [...out, entries('B1-R1', 'B1-P1', lag)]
  const known = stamps.find(s => s.channel === ch)?.known
  if (known !== undefined) out.push(entries('B1-O1', 'B1-P1', known, 0, 0, 1400))
  return [
    ...out,
    entries('B1-F2', 'B1-O1', 963 + lag, 700, 0, 700),
    entries('B1-C1', 'B1-O1', 1500 + lag, 700, 700),
    entries('B1-C1-R2', 'B1-C1', 1560 + lag, 700, 700, 0, 2),
  ]
}

export const receipts = (kind: Mode, p: Mark, m: Mark) => {
  const stamps = timing(kind, p, m)
  return { stamps, deliveries: channels.map(ch => inbox(kind, ch, stamps)) }
}
