import { describe, expect, it } from 'vitest'
import type { Bar, Detail, MarketEvent } from '@stock/contracts'
import { CLOSE, OPEN, seconds } from './axis'
import { groupPins, markerSize, resolveSeek, trackLabel } from './interaction'
import { coordinates } from './paint'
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
