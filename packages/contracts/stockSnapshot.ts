import type { QuoteFailure } from './online'

// Provider flags only. No event clock, tradability claim or price signal.
export interface StockSnapshot {
  source: 'wmshare/snapshot'
  symbol: string
  date: string
  sampledLabel: boolean
  special: boolean | null
  suspended: boolean | null
  closeFen: number | null
  shares: number | null
  amountFen: number | null
  requestedAt: number
  receivedAt: number
  checkedAt: number
}

export type SnapshotReply = { ok: true; snapshot: StockSnapshot; retryAt?: number } | QuoteFailure
