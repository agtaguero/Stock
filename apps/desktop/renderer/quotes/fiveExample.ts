import { ends, fiveHeader } from './fiveMinute'

// This explicit demo is never compared to an online price or used to populate a query.
export function fiveExample() {
  const records = [fiveHeader]
  for (const [series, date] of ['2026-03-23', '2026-03-25', '2026-03-26', '2026-03-27'].entries()) {
    let previous = 2150 + series * 41
    for (const [slot, end] of ends.entries()) {
      if (series === 1 && [8, 9, 24, 39, 40, 41].includes(slot)) continue
      const halt = series === 2 && slot === 18
      const move = Math.round(Math.sin(slot * 0.28 + series) * 4 + Math.cos(slot * 1.73) * 8) + 1
      const close = halt ? previous : previous + move
      const high = Math.max(previous, close) + (halt ? 0 : (slot % 9) + 1)
      const low = Math.min(previous, close) - (halt ? 0 : (slot % 6) + 1)
      const shares = halt
        ? 0
        : 100 * (320 + Math.round(125 * Math.sin(slot * 0.74)) + 6 * (24 - slot) ** 2)
      const amount = (shares * (previous + close)) / 200
      records.push(
        [
          date,
          date.replaceAll('-', '') + end.replace(':', '') + '00000',
          'sz.000001',
          previous / 100,
          high / 100,
          low / 100,
          close / 100,
          shares,
          amount,
          3,
        ].join(','),
      )
      previous = close
    }
  }
  return new TextEncoder().encode(records.join('\n'))
}
