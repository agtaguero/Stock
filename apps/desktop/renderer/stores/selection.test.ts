import { describe, expect, it } from 'vitest'
import type { Detail, Snapshot, Quote, Cursor } from '@stock/contracts'
import {
  compareAt,
  exampleSymbols,
  frameKey,
  initial,
  linkCursor,
  listing,
  loadFrame,
  move,
  updateRows,
} from './selection'

const a: Quote = {
  symbol: 'DEMO01',
  name: '澄远动力',
  price: 35.37,
  prevClose: 34.9,
  spark: [],
  time: '10:32:59',
}
const b: Quote = { ...a, symbol: 'DEMO02', name: '松云材料' }
const cursor: Cursor = { symbol: a.symbol, at: '10:33:01', library: 'demo', replay: true }
const snap: Snapshot = {
  date: '2026-12-29',
  at: cursor.at,
  quotes: [a, b],
  indices: [],
  dataset: 'offline',
  sequence: 8,
}
const item = { quote: a, bars: [], events: [] } as unknown as Detail

describe('watchlists and observation context', () => {
  it('keeps unaffected rows stable when a delta is received', () => {
    const before = [a, b]
    expect(updateRows(before, [])).toBe(before)
    expect(updateRows(before, [{ ...a, price: 35.38 }])[1]).toBe(b)
  })
  it('matches permanent ids and preserves explicit order', () => {
    expect(listing(snap, [{ name: '样本', symbols: [b.symbol, a.symbol] }], 0)).toEqual([b, a])
    expect(move(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a'])
    expect(move(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b'])
  })
  it('handles the three window modes distinctly', () => {
    const other = { ...cursor, symbol: b.symbol, at: '14:32:08', replay: false }
    expect(linkCursor(other, cursor, 'symbol')).toEqual({ ...cursor, symbol: b.symbol })
    expect(linkCursor(other, cursor, 'time')).toEqual({ ...other, symbol: a.symbol })
    expect(linkCursor(other, cursor, 'follow')).toEqual(cursor)
  })
  it.each(exampleSymbols)(
    'only the explicit preset changes the selected stock and time from %s',
    symbol => {
      const current = { ...initial, symbol, at: '17:20:00' }
      expect(compareAt(current, ['DEMO01'], false)).toMatchObject({ symbol, at: '17:20:00' })
      expect(compareAt(current, exampleSymbols, true)).toMatchObject({
        symbol: 'DEMO01',
        at: '14:32:00',
        compared: ['DEMO02', 'DEMO03', 'DEMO04'],
      })
      expect(current).toMatchObject({ symbol, at: '17:20:00', compared: [] })
    },
  )
  it('separates the query keys for library, symbol, second, period, comparison and historical mode', () => {
    const base = { ...initial, ...cursor }
    const cases = [
      base,
      { ...base, library: 'personal' as const },
      { ...base, at: '10:33:00' },
      { ...base, symbol: b.symbol },
      { ...base, period: 'day' as const },
      { ...base, compared: [b.symbol] },
      { ...base, replay: false },
    ]
    expect(new Set(cases.map(frameKey)).size).toBe(cases.length)
  })
  it('only falls back to the same stock and time when candles are missing', async () => {
    const selected = { ...initial, ...cursor, period: 'day' as const }
    const steps: string[][] = []
    const result = await loadFrame(selected, snap, async (...args) => {
      steps.push(args)
      return item
    })
    expect(steps).toEqual([
      [a.symbol, cursor.at, 'day'],
      [a.symbol, cursor.at, '1d'],
    ])
    expect(result.cursor).toEqual(cursor)
    expect(result.missing).toContain('保留当前分时')
  })
  it('does not render inconsistent data, stale quotes or future events', async () => {
    const selected = { ...initial, ...cursor }
    await expect(loadFrame(selected, snap, async () => ({ ...item, quote: b }))).rejects.toThrow(
      '版本不一致',
    )
    await expect(loadFrame(selected, { ...snap, at: '10:33:00' }, async () => item)).rejects.toThrow(
      '时间不一致',
    )
    await expect(
      loadFrame(selected, snap, async () => ({
        ...item,
        events: [{ time: '2026-12-29 10:33:05', title: '', description: '', kind: 'research' }],
      })),
    ).rejects.toThrow('超出')
  })
})
