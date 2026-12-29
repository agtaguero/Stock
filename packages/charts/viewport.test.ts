import { describe, expect, it } from 'vitest'
import type { Bar } from '@stock/contracts'
import { candleView, parseView, shiftCandles, visibleAverage, zoomCandles } from './viewport'

const bars: Bar[] = Array.from({ length: 483 }, (_, i) => ({
  time: new Date(Date.UTC(2025, 0, i + 1)).toISOString().slice(0, 10) + ' 09:30:00',
  open: i + 1,
  high: i + 1,
  low: i + 1,
  close: i + 1,
  volume: 100,
  average: i + 1,
  complete: i < 482,
}))
describe('K line viewport', () => {
  it('opens at the most recent eighty daily bars, with bounded short, weekly and empty histories', () => {
    expect(candleView(bars, 'day')).toEqual({ first: 403, count: 80 })
    expect(candleView(bars.slice(0, 5), 'day')).toEqual({ first: 0, count: 5 })
    expect(candleView([], 'day')).toEqual({ first: 0, count: 0 })
    expect(candleView(bars, 'day', undefined, bars.length)).toEqual({ first: 0, count: 483 })
    expect(candleView(bars, 'week')).toEqual({ first: 0, count: 483 })
  })
  it('honours an end date across backfill, clamps missing dates and follows a live right edge', () => {
    const saved = { count: 70, through: bars[220]!.time, reference: null }
    expect(candleView(bars, 'day', saved)).toEqual({ first: 151, count: 70 })
    expect(candleView(bars.slice(100), 'day', saved)).toEqual({ first: 51, count: 70 })
    expect(candleView(bars.slice(0, 25), 'day', saved)).toEqual({ first: 0, count: 25 })
    expect(candleView(bars, 'day', { ...saved, through: null })).toEqual({ first: 413, count: 70 })
  })
  it('keeps the same bar under the pointer without leaking off either edge', () => {
    for (const factor of [0.8, 1.25, 0.5, 2]) {
      for (const anchor of [0, 0.03, 0.485, 0.5, 0.82, 1]) {
        const zoom = zoomCandles({ first: 210, count: 80 }, bars.length, factor, anchor)
        const slot = (n: number) => Math.min(n - 1, Math.floor(n * anchor))
        expect(zoom.first + slot(zoom.count)).toBe(210 + slot(80))
      }
    }
    const latest = candleView(bars, 'day')
    expect(shiftCandles(latest, bars.length, -9999).first).toBe(0)
    expect(shiftCandles(latest, bars.length, 9999)).toEqual(latest)
    expect(zoomCandles(latest, bars.length, 88, 0)).toEqual({ first: 0, count: 483 })
    expect(zoomCandles(latest, bars.length, 0.001, 1)).toEqual({ first: 471, count: 12 })
  })
  it('warms the moving average using earlier bars and excludes later ones', () => {
    expect(visibleAverage(bars, { first: 30, count: 3 }, 5)).toEqual([29, 30, 31])
    expect(visibleAverage(bars, { first: 2, count: 3 }, 5)).toEqual([null, null, 3])
    expect(visibleAverage(bars, { first: 50, count: 2 }, 20)).toEqual([41.5, 42.5])
  })
  it('ignores malformed, unsafe or obsolete local preferences', () => {
    const view = { count: 70, through: bars[220]!.time, reference: null }
    expect(parseView(JSON.stringify(view))).toEqual(view)
    for (const bad of [
      null,
      '',
      '{}',
      '{',
      'null',
      '[]',
      '5',
      JSON.stringify({ ...view, count: 0 }),
      JSON.stringify({ ...view, count: 0.7 }),
      JSON.stringify({ ...view, through: '~' }),
    ]) {
      expect(parseView(bad)).toBeUndefined()
    }
  })
})
