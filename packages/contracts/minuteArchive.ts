import type { QuoteFailure } from './online'
import { quoteSession, shanghaiStamp } from './online'

export interface MinuteQuery {
  symbol: string
  date: string
}

// Only previous Shanghai calendar days inside the documented 120-day window.
export function closedMinuteDate(date: string, now: number) {
  if (
    !Number.isSafeInteger(now) ||
    now <= 0 ||
    now >= Date.UTC(10000, 0, 1) - 8 * 3600_000 ||
    !/^\d{4}-\d\d-\d\d$/.test(date)
  )
    return false
  const stamp = Date.parse(date)
  if (
    !Number.isFinite(stamp) ||
    new Date(stamp).toISOString().slice(0, 10) !== date ||
    quoteSession(date) === false
  )
    return false
  const age = (Date.parse(shanghaiStamp(now).slice(0, 10)) - stamp) / 86_400_000
  return age >= 1 && age <= 120
}

export type MinuteQuality = 'sampled' | 'repaired' | 'exact' | 'sealed' | 'unknown'
export interface ArchivedMinute {
  // Start labels in this source: 09:30..11:29, 13:00..15:00.
  // No implied trade, release or execution clock.
  slot: number
  closeFen: number
  spread: { openFen: number; highFen: number; lowFen: number } | null
  quality: MinuteQuality
  shares: number
  amountFen: number
}

export interface MinuteArchive extends MinuteQuery {
  updatedLabel: string
  source: 'wmshare/min_bars'
  identity: 'echoed' | 'request-only'
  requestedAt: number
  receivedAt: number
  checkedAt: number
  bars: ArchivedMinute[]
}

export type MinuteReply = { ok: true; archive: MinuteArchive; retryAt?: number } | QuoteFailure
