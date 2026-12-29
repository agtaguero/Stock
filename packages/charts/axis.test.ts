import { describe, expect, it } from 'vitest'
import type { Bar, Detail } from '@stock/contracts'
import {
  ARCHIVE,
  CLOSE,
  AFTERNOON,
  MORNING_END,
  OPEN,
  average,
  continuous,
  seconds,
  stamp,
  timeline,
  scaleFor,
} from './axis'

const bar = (time: string, value = 10): Bar => ({
  time: '2026-12-29 ' + time,
  open: value,
  high: value,
  low: value,
  close: value,
  average: value,
  volume: 100,
  complete: true,
})

describe('Shanghai trading day', () => {
  it.each([CLOSE, ARCHIVE])('round-trips observations to a second for horizon %d', end => {
    const axis = timeline(end)
    for (const t of [OPEN, 37979, 37980, 37981, 37985, MORNING_END, 43200, AFTERNOON, end]) {
      expect(axis.time(axis.ratio(t))).toEqual(t)
      expect(seconds(stamp(t))).toEqual(t)
    }
    expect(axis.time(1.1)).toBe(end)
    expect(axis.time(-0.1)).toBe(OPEN)
  })
  it('accepts clock and dated timestamps', () => {
    expect(seconds('2026-12-29 10:33:01')).toBe(seconds('10:33:01'))
    expect(stamp(37981)).toBe('10:33:01')
  })
  it('does not infer a connecting line through gaps or lunch', () => {
    expect(continuous(bar('09:30:00'), bar('09:31:00'))).toBe(true)
    expect(continuous(bar('09:30:00'), bar('09:32:00'))).toBe(false)
    expect(continuous(bar('11:29:00'), bar('13:00:00'))).toBe(false)
    const data = [bar('09:30:00', 20), bar('09:31:00'), bar('09:34:00', 12)]
    expect(average(data, 2, true)).toEqual([null, 15, null])
    expect(average(data, 2, false)).toEqual([null, 15, 11])
  })
  it('uses each symbol’s own limit for comparison', () => {
    const detail = (high: number, limitUp: number) =>
      ({
        quote: { prevClose: 10 },
        bars: [bar('09:30:00', high)],
        limitUp,
        limitDown: 20 - limitUp,
      }) as Detail
    expect(scaleFor([detail(10.09, 11)], '1d')).toBe(3)
    expect(scaleFor([detail(11, 11), detail(10.7, 12)], '1d')).toBe(20)
    expect(scaleFor([detail(13.4, 11)], '1d')).toBeGreaterThanOrEqual(34)
  })
})
