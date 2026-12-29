import { expect, it } from 'vitest'
import type { Quote } from '@stock/contracts'
import { belongsToLoad, frameSummary, subset, toggle } from './tape'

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
