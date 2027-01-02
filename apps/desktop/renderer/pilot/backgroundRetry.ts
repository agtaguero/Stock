import { type Selection, minutes, quote } from './backgroundOrder'
import type { Evidence } from './printTiming'

export const histories = ['once', 'twice', 'limit', 'unknown', 'accepted', 'proof', 'conflict'] as const
export const modes = [
  'closed',
  'window',
  'offline',
  'pending',
  'synced',
  'restart',
  'renew',
  'refollow',
  'copy',
  'expiry',
] as const
export type History = (typeof histories)[number]
export type Mode = (typeof modes)[number]
export const previous: Record<History, readonly number[]> = {
  once: [3],
  twice: [3, 8],
  limit: [3, 8, 38],
  unknown: [],
  accepted: [],
  proof: [],
  conflict: [3],
}
export function earliest(history: History, mode: Mode) {
  const last = previous[history].at(-1) ?? 3
  return last + Number(mode === 'expiry' && last > 3)
}

export function retry(history: History, mode: Mode, when: number) {
  if (
    !histories.includes(history) ||
    !modes.includes(mode) ||
    !Number.isSafeInteger(when) ||
    when < earliest(history, mode) ||
    when > 963
  )
    throw Error('请选择已登记的拒收记录及检查时刻')
  const failures = previous[history]
  const after = history === 'once' ? failures[0] + 5 : history === 'twice' ? failures[1] + 30 : null
  const allowed = mode === 'closed' || mode === 'synced' || mode === 'renew'
  // The original reminder expires at the first fill. No need to wait for its
  // grouped notification. A receipt after expiry still belongs in the journal.
  const expired = when >= 960
  const sent = after !== null && when >= after && !expired && allowed
  const delivered = sent ? when + 4 : null
  const known = sent ? when + 5 : null
  const stamps: Evidence[] = [{ channel: 'phone', delivered: 1, known: 2 }]
  const usable = delivered !== null && delivered < 960
  if (usable && known !== null) stamps.push({ channel: 'email', delivered, known })
  const count = Math.max(1, failures.length) + Number(sent)
  const candidates = (method: Selection) =>
    minutes.map(wait => ({ wait, ...quote(stamps, method, wait) }))
  return { after, allowed, expired, count, sent, delivered, known, usable, candidates }
}
