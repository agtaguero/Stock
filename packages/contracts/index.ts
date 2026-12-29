export * from './market'
import type { Quote, Detail, Period } from './market'

export type Library = 'demo' | 'personal'
export interface Snapshot {
  at: string // HH:MM:SS
  date: string // 2026-12-29
  dataset: string
  sequence: number
  quotes: Quote[]
  indices: Quote[]
}
export interface Group { name: string; symbols: string[] }
export interface Alert {
  id: string
  symbol: string
  metric: 'price' | 'change' | 'volume'
  direction: 'above' | 'below'
  value: number
  enabled: boolean
}
export interface Preferences {
  revision: number
  // first group always exists. demo initially all 13, personal []
  groups: Group[]
  alerts: Alert[]
}
export interface Cursor { symbol: string; at: string; replay: boolean; library: Library }
export type LinkMode = 'follow' | 'symbol' | 'time'
export interface Delta {
  at: string
  sequence: number
  dataset: string
  quotes: Quote[] // changed only
  indices: Quote[] // changed only
}
export interface Client {
  snapshot(at: string): Promise<Snapshot>
  detail(symbol: string, at: string, period?: Period): Promise<Detail>
  preferences(library: Library): Promise<Preferences>
  save(library: Library, prefs: Preferences): Promise<Preferences>
  // Play one second of demo per wall-clock second until unsubscribed. Sequence recovery handled here.
  stream(from: Snapshot, onDelta: (data: Delta) => void, status: (state:'online'|'offline'|'recovering'|'done') => void): () => void
  // main window broadcasts cursor to secondary windows. Child does not publish.
  publish(cursor: Cursor): void
  onCursor(fn: (cursor: Cursor) => void): () => void
  newWindow(cursor: Cursor, mode: LinkMode): void
  // Returns child bootstrap for secondary only, or null in primary
  initialWindow(): Promise<{ cursor: Cursor; mode: LinkMode } | null>
}
