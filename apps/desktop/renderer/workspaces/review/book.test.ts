import { describe, expect, it } from 'vitest'
import type { Portfolio, Quote } from '@stock/contracts'
import { markBook } from './book'

const first: Quote = {
  symbol: 'DEMO02',
  name: '松云材料',
  price: 23.01,
  prevClose: 23,
  spark: [],
  time: '10:00:00',
}
const second: Quote = { ...first, symbol: 'DEMO03', name: '白杉光学', price: 31.2 }
const quotes = [first, second]
const position = { symbol: first.symbol, team: 'B' as const, shares: 100, targetBp: 3000 }
const book: Portfolio = {
  cashFen: 10000,
  previousFen: 500000,
  initialFen: 500000,
  positions: [position, { ...position, symbol: second.symbol }],
}
describe('same-frame account valuation', () => {
  it('rounds each price to fen before multiplying and balances all allocations', () => {
    const result = markBook(book, quotes)!
    expect(result.equity).toBe(552100)
    expect(result.allocations.map(p => p.target)).toEqual([0, 60, 0, 40])
    expect(result.allocations.reduce((n, p) => n + p.actual, 0)).toBeCloseTo(100)
    expect(result.daily).toBeCloseTo(10.42)
    expect(markBook({ ...book, cashFen: 0, positions: [] }, quotes)).toBeNull()
  })
  it('never guesses missing or duplicate positions and prices, invalid quantities or overflowing money', () => {
    for (const bad of [[first], [...quotes, first], [{ ...first, price: -23 }, second]])
      expect(markBook(book, bad)).toBeNull()
    for (const bad of [
      { cashFen: 1.25 },
      { cashFen: -1 },
      { initialFen: 0 },
      { previousFen: NaN },
      { positions: [position, position] },
      { positions: [{ ...position, shares: Number.MAX_SAFE_INTEGER }] },
      { positions: [{ ...position, shares: 0.5 }] },
      { positions: [{ ...position, targetBp: 10100 }] },
    ])
      expect(markBook({ ...book, ...bad }, quotes)).toBeNull()
  })
})
