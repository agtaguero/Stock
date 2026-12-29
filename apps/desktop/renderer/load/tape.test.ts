import { expect, it } from 'vitest'
import type { Quote } from '@stock/contracts'
import { advance, belongsToLoad, frameSummary, subset, toggle } from './tape'

const quotes: Quote[] = Array.from({ length: 5000 }, (_, i) => ({
  symbol: 'TEST' + String(i + 1).padStart(4, '0'),
  name: '合成' + (i + 1),
  price: 10,
  prevClose: 10,
  time: '15:00:00',
  spark: [],
}))
const watched = new Set(quotes.slice(0, 300).map(q => q.symbol))

it('matches 5,000 synthetic stocks in order, keeping all mutations temporary', () => {
  expect(subset(quotes, watched, false, '')).toBe(quotes)
  expect(subset(quotes, watched, true, '')).toHaveLength(300)
  expect(subset(quotes, watched, false, ' test5000 ')).toEqual([quotes.at(-1)])
  expect(subset(quotes, watched, true, 'TEST5000')).toEqual([])
  const next = toggle(watched, 'TEST5000')
  expect(subset(quotes, next, true, '合成5000')).toEqual([quotes.at(-1)])
  expect(toggle(next, 'TEST5000')).toEqual(watched)
  expect(watched.size).toBe(300)
})

it('uses nearest rank and counts only intervals exceeding 50 ms', () => {
  expect(frameSummary([])).toBeNull()
  const times = Array.from({ length: 20 }, (_, i) => (i === 0 ? 60 : 32 + i - 1))
  expect(frameSummary(times)).toEqual({ n: 20, over50: 1, p95: 50 })
  expect(times[0]).toBe(60)
})

it('requires both verified load counts, even on a successful transport response', () => {
  const report = { load: { quote_count: 5000, history_count: 5000 } }
  expect(belongsToLoad(report, 5000, 5000)).toBe(true)
  expect(belongsToLoad(report, 4999, 5000)).toBe(false)
  expect(belongsToLoad(report, 5000, 4999)).toBe(false)
  expect(belongsToLoad({ load: {} }, 5000, 5000)).toBe(false)
  expect(belongsToLoad({}, 5000, 5000)).toBe(false)
})

it('accepts only the next complete 5,000-stock tick in fixed symbol order', () => {
  const original = {
    sequence: 0,
    quotes: quotes.map(q => ({ ...q, time: '14:32:08', spark: Array(18).fill(10) })),
  }
  const pricesFen: number[] = Array(5000).fill(1001)
  const first = { dataset: 'p0-load/v1' as const, at: '14:32:09', sequence: 1, pricesFen }
  const next = advance(original, first)
  expect(next.quotes[4999]).toMatchObject({ symbol: 'TEST5000', price: 10.01, time: '14:32:09' })
  expect(next.quotes[0].spark).toHaveLength(18)
  expect(next.quotes[0].spark.at(-1)).toBe(10.01)
  expect(original.quotes[0].price).toBe(10)
  expect(() => advance(next, first)).toThrow()
  expect(() => advance(original, { ...first, pricesFen: pricesFen.slice(0, -1) })).toThrow()
  expect(() => advance(original, { ...first, sequence: 2 })).toThrow()
  expect(() => advance(original, { ...first, at: '14:32:10' })).toThrow()
  expect(() => advance({ ...original, quotes: original.quotes.toReversed() }, first)).toThrow()
  pricesFen[4999] = 1002
  expect(() => advance(original, first)).toThrow()
  expect(original.quotes[0].time).toBe('14:32:08')
})
