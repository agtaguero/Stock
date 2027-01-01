import type { QuoteFailure } from './online'

export type DayFile = 'origin' | 'factor'
export type DayQuery = { symbol: string; file: DayFile }

// Only dated daily references. Never attach these numbers to a live tick.
// Price units are 1/10,000 yuan. An unavailable previous reference stays null.
export interface OriginDay {
  date: string
  close: number
  prior: number | null
  open: number
  high: number
  low: number
  // Optional for price-only review. A blank field differs from a value
  // with incompatible precision, and neither stands for zero.
  shares?: number | null | 'invalid'
  amountFen?: number | null | 'invalid'
}

export interface FactorDay {
  date: string
  factor: string
}

export interface FileCheck {
  source: 'moneytree'
  symbol: string
  requestedAt: number
  receivedAt: number
  checkedAt: number
  rows: number
  earlier: number
  today: number
  rejected: number
  sample: { date: string; line: number; issue: 'price' | 'factor' | 'session' } | null
}

export type FileDays = FileCheck &
  ({ file: 'origin'; days: OriginDay[] } | { file: 'factor'; days: FactorDay[] })
export type DayReply = { ok: true; history: FileDays; retryAt?: number } | QuoteFailure
