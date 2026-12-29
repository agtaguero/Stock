import { describe, expect, it } from 'vitest'
import type { Detail } from '@stock/contracts'
import { comparisonMetrics } from './comparisonMetrics'

const stock = {
  quote: { price: 12, prevClose: 10 },
  volume: 75000,
  limitUp: 12,
  comparison: { close5: 10, close20: 15, averageVolume5: 100000 },
} as Detail

describe('shared minute comparisons', () => {
  it('uses each historical close and the actual limit price', () => {
    expect(comparisonMetrics(stock, '13:00:00')).toEqual({
      today: 20,
      five: 20,
      twenty: -20,
      volumeRatio: 1.5,
      toLimit: 0,
    })
    expect(comparisonMetrics({ ...stock, limitUp: 15 }, '13:00:00').toLimit).toBe(25)
  })
  it('stops accumulating elapsed trading time for lunch and after close', () => {
    for (const at of ['11:30:00', '12:23:45', '13:00:00'])
      expect(comparisonMetrics(stock, at).volumeRatio).toBe(1.5)
    expect(comparisonMetrics(stock, '14:00:00').volumeRatio).toBe(1)
    expect(comparisonMetrics(stock, '15:00:00').volumeRatio).toBe(0.75)
    expect(comparisonMetrics(stock, '17:20:00').volumeRatio).toBe(0.75)
    expect(comparisonMetrics(stock, '09:30:00').volumeRatio).toBeNull()
  })
  it('does not invent a change when no previous close is available', () => {
    const item = { ...stock, quote: { ...stock.quote, prevClose: 0 } }
    expect(comparisonMetrics(item, '14:00:00').today).toBeNull()
    expect(comparisonMetrics({ ...item, volume: -1 }, '14:00:00').volumeRatio).toBeNull()
  })
  it('leaves absent histories and invalid denominators unknown', () => {
    for (const comparison of [undefined, null, { close5: 0, close20: -1, averageVolume5: 0 }]) {
      expect(comparisonMetrics({ ...stock, limitUp: 0, comparison }, '10:30:00')).toEqual({
        today: 20,
        five: null,
        twenty: null,
        volumeRatio: null,
        toLimit: null,
      })
    }
  })
})
