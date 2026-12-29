import { describe, expect, it } from 'vitest'
import type { Bar, Detail } from '@stock/contracts'
import { CLOSE, plot } from './axis'
import { coordinates, type ChartSpec } from './paint'
import { labelsFor } from './labels'
import { priceAxis } from './prices'

function row(value: number): Bar {
  return {
    time: '2026-12-29 14:59:00',
    high: value,
    low: value,
    open: value,
    close: value,
    average: value,
    complete: true,
    volume: 100,
  }
}

describe('visible price scale', () => {
  it('prices candles in yuan, keeps visible moving averages on-screen and anchors the chosen close', () => {
    const box = plot(864, 600, 13)
    const bars = [row(8), row(9), row(12)]
    const { yPrice, ticks } = priceAxis(bars, box, 13, bars[1]!, { 5: [7, 9, 14] })
    expect(box.baseline).toBe(yPrice(9))
    expect(yPrice(14)).toBeGreaterThan(box.top)
    expect(yPrice(7)).toBeLessThan(box.bottom)
    expect(ticks.length).toBeGreaterThanOrEqual(2)
    expect(ticks.every(t => /^\d+\.\d\d$/.test(t.text))).toBe(true)
    expect(ticks.every(t => Math.abs(t.y - box.baseline) > 20)).toBe(true)
  })
  it('keeps a finite baseline for a flat bar and uses the open before the first close', () => {
    for (const v of [0.01, 1, 10, 1290]) {
      const box = plot(430, 322, 16.9)
      const flat = row(v)
      const pos = priceAxis([flat], box, 16.9, flat)
      expect(pos.yPrice(v)).toBeGreaterThan(box.top)
      expect(pos.yPrice(v)).toBeLessThan(box.bottom)
      expect(pos.yPrice(v)).toBe(box.baseline)
    }
    const incomplete = { ...row(15), open: 12, low: 10, complete: false }
    const box = plot(864, 650, 13)
    expect(priceAxis([incomplete], box, 13, incomplete).yPrice(12)).toBe(box.baseline)
  })
})

describe('comparison label geometry', () => {
  it('reserves the zero line and reference as four returns cluster across display sizes', () => {
    for (const prices of [
      [10, 10, 10, 10],
      [10.01, 10.02, 10.03, 10.04],
      [9, 9, 9, 9],
      [9.98, 9.99, 10.01, 10.02],
      [11, 11, 11, 11],
    ]) {
      const series = prices.map(
        (price, i) =>
          ({
            quote: { name: '示例证券', symbol: 'S' + i, price, prevClose: 10 },
            bars: [row(price)],
          }) as Detail,
      )
      const spec: ChartSpec = {
        series,
        period: '1d',
        at: '15:00:00',
        end: CLOSE,
        indicators: [],
        highlight: '',
        extent: 10,
        span: 1,
        offset: 0,
      }
      for (const width of [426, 430, 780, 1180]) {
        for (const rem of [13, 16.9]) {
          const size = { width, height: 19 * rem, rem, dpr: 1, baseline: 65 }
          const timeline = coordinates(spec, size)
          const { box } = timeline
          const { ends, base } = labelsFor(spec, size, timeline)
          expect(ends).toHaveLength(4)
          ends.forEach((point, i) => {
            expect(Math.abs(point.top - box.baseline)).toBeGreaterThan(rem * 0.7)
            expect(Math.abs(point.top - base.y)).toBeGreaterThan(rem)
            expect(point.top).toBeGreaterThanOrEqual(box.top)
            expect(point.top).toBeLessThan(box.volumeTop)
            if (i) expect(point.top - ends[i - 1]!.top).toBeGreaterThan(rem * 1.2)
          })
        }
      }
    }
  })
})
