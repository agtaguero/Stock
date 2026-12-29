// Shanghai time, 2026-12-29. Prices CNY, volumes in shares, turnover CNY, rates in percentage points.
export type Period = '1d' | '5d' | 'day' | 'week' | 'month'

export interface Quote {
  symbol: string // DEMO01 澄远动力, DEMO02 松云材料, DEMO03 白杉光学, DEMO04 北榆食品
  name: string
  price: number
  prevClose: number
  spark: number[] // price points, truncated at asOf
  time: string // HH:MM:SS, most recent trade
}

export interface Bar {
  time: string // YYYY-MM-DD HH:MM:SS Shanghai, start label including date
  open: number
  high: number
  low: number
  close: number
  volume: number // shares
  average: number // intraday VWAP, otherwise close
  complete: boolean
}

export interface Level {
  price: number
  volume: number // shares
}

export interface Trade extends Level {
  time: string // HH:MM:SS
  side: 'buy' | 'sell' | 'neutral'
}
export interface MarketEvent {
  time: string // YYYY-MM-DD HH:MM:SS
  title: string
  description: string
  kind: 'announcement' | 'alert' | 'research' | 'order'
}

export interface Detail {
  quote: Quote
  open: number
  high: number
  low: number
  amount: number // CNY
  volume: number
  average: number
  turnover: number // e.g. 2.11
  limitUp: number
  limitDown: number
  bids: Level[] // best first
  asks: Level[] // best first
  trades: Trade[] // newest first
  bars: Bar[] // requested period, [] if unavailable
  events: MarketEvent[]
  profile: string
  industry: string
  financials: { label: string; value: string; date: string }[]
  reason: string // W summary, at that time
  evidence: string[] // explanatory details
}
