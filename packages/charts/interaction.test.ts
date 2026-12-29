import { describe, expect, it } from 'vitest'
import type { Bar, Detail, MarketEvent } from '@stock/contracts'
import { CLOSE, OPEN, seconds } from './axis'
import { groupPins, markerSize, resolveSeek, trackLabel } from './interaction'
import { coordinates } from './paint'
import { labelsFor } from './labels'
import type { ChartSpec } from './paint'

const date = '2026-12-29'
const event = (time: string, kind: MarketEvent['kind'] = 'alert'): MarketEvent => ({
  eventId: kind + time,
  catalogue: null,
  time: date + ' ' + time,
  kind,
  title: time,
  description: '',
})
const alerts = [
  event('10:33:00'),
  event('10:33:01'),
  event('10:33:05', 'research'),
  event('10:34:08', 'research'),
]
const project = (time: number) => (time - OPEN) / 19 + 24
const inverse = (x: number) => Math.round((x - 24) * 19 + OPEN)
const bar: Bar = {
  time: date + ' 09:30:00',
  open: 10,
  high: 10,
  low: 9,
  close: 9,
  average: 9.5,
  volume: 100,
  complete: true,
}
const stock = { bars: [bar], quote: { symbol: 'DEMO01', prevClose: 10 } } as Detail
const spec: ChartSpec = {
  series: [stock],
  period: '1d',
  at: '14:32:08',
  end: CLOSE,
  indicators: ['volume'],
  highlight: '',
  extent: 10,
  span: 1,
  offset: 0,
}

describe('event targets and moon', () => {
  it('selects only an already confirmed alert and preserves the original event order', () => {
    const x = project(seconds('10:33:00'))
    const selection = (at: string) => groupPins([...alerts].reverse(), at, date, 0, 800, project)
    expect(selection('10:32:59')).toEqual([])
    expect(resolveSeek(selection('10:33:00'), x, project, inverse)).toBe(seconds('10:33:00'))
    expect(resolveSeek(selection('10:33:01'), x, project, inverse)).toBe(seconds('10:33:01'))
    expect(selection('17:20:00')[0]?.events).toEqual(alerts)
    expect(resolveSeek(selection('17:20:00'), x, project, inverse)).toBe(seconds('10:33:01'))
    expect(resolveSeek(selection('17:20:00'), x + 7, project, inverse)).toBe(inverse(x + 7))
  })
  it.each([13, 16.9])('keeps targets at least 24px without collisions at font size %i', rem => {
    for (const zoom of [1, 2, 4, 8]) {
      const positions = [100, 101, 117, 140, 165, 265, 285, 484, 640]
      const events = positions.map((_, i) => event('10:00:0' + i))
      const pins = groupPins(events, '17:20:00', date, 0, 720, t => positions[t - 36000]! * zoom)
      pins.forEach((pin, i) => {
        const next = pins[i + 1]
        const size = markerSize(pin, next, 420, 720, rem)
        expect(size.width).toBeGreaterThanOrEqual(24)
        if (next) expect(pin.x + size.width).toBeLessThan(next.x)
      })
    }
  })
  it('moves short activity labels to the other side of the cursor, and avoids clipping longer text', () => {
    expect(trackLabel(864, 13, 24, 650, 674, '在研究')).toBeGreaterThan(674)
    expect(trackLabel(864, 13, 24, 192, 674, '在读订单公告')).toBe(203)
    expect(trackLabel(864, 13, 24, null, 757, '12 月 23 日立题 · 提价传得下去吗？')).toBeLessThan(480)
  })
})

describe('shared projection', () => {
  it('holds the same horizon across switches and never puts a limit-down move in the volume pane', () => {
    const a = coordinates(spec, { width: 864, height: 610, rem: 13, dpr: 1, baseline: 298 })
    const b = coordinates(spec, { width: 864, height: 730, rem: 13, dpr: 2, baseline: 298 })
    expect(a.box.baseline).toBe(b.box.baseline)
    expect(a.yPrice(9, 10)).toBeLessThan(a.box.volumeTop)
    expect(b.yPrice(9, 10)).toBeLessThan(b.box.volumeTop)
  })
  it('preserves observation seconds through zooming and panning', () => {
    for (const span of [0.125, 0.25, 0.5, 1]) {
      const pos = coordinates(
        { ...spec, span, offset: (1 - span) * 0.78 },
        { width: 430, height: 365, rem: 16.9, dpr: 2 },
      )
      for (const at of [
        '10:32:59',
        '10:33:00',
        '10:33:01',
        '10:33:05',
        '11:30:00',
        '13:00:00',
        '15:00:00',
      ]) {
        expect(pos.timeAt(pos.xTime(seconds(at)))).toBe(seconds(at))
      }
    }
  })
})

describe('price readouts', () => {
  it.each([13, 16.9])(
    'moves the reference clear of the latest price without shifting the data at %i',
    rem => {
      for (const width of [426, 430, 440, 780, 864]) {
        for (const height of [19 * rem, 370, 616]) {
          const surface = { width, height, rem, dpr: 1, baseline: 0.32 * height }
          for (const price of [9, 9.9, 9.99, 10, 10.01, 10.2, 10.9, 11]) {
            const quote = { ...stock.quote, price }
            const row = { ...bar, time: date + ' 14:59:00', low: price, close: price, high: price }
            const test = { ...spec, at: '15:00:00', series: [{ ...stock, quote, bars: [row] }] }
            const plot = coordinates(test, surface)
            const labels = labelsFor(test, surface, plot)
            const end = labels.ends[0]!
            expect(end.y).toBe(plot.yPrice(price, 10))
            expect(end.text).toBe(price.toFixed(2))
            expect(labels.base.text).toBe('昨收 10.00')
            expect(Math.abs(labels.base.y - end.top)).toBeGreaterThan(rem)
            expect(labels.base.y).toBeLessThan(plot.box.volumeTop)
            expect(end.top).toBeLessThan(plot.box.volumeTop)
          }
        }
      }
    },
  )
  it('keeps coincident four-stock values apart, above the volume row and off the reference', () => {
    const surface = { width: 426, height: 322, rem: 16.9, dpr: 1, baseline: 93 }
    const series = [0, 1, 2, 3].map(i => ({
      ...stock,
      quote: { ...stock.quote, symbol: 'S' + i, price: 10 },
      bars: [{ ...bar, time: date + ' 14:59:00', close: 10 }],
    }))
    const test = { ...spec, at: '15:00:00', series }
    const plot = coordinates(test, surface)
    const { ends, base } = labelsFor(test, surface, plot)
    expect(ends).toHaveLength(4)
    ends.forEach((tag, i) => {
      expect(tag.y).toBe(plot.box.baseline)
      expect(Math.abs(tag.top - base.y)).toBeGreaterThan(surface.rem)
      expect(tag.top).toBeLessThan(plot.box.volumeTop)
      if (i) expect(tag.top - ends[i - 1]!.top).toBeGreaterThan(surface.rem)
    })
  })
})
