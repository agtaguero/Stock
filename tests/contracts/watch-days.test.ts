import { expect, it } from 'vitest'
import { quoteSession, type QuoteGroup } from '@stock/contracts'
import { readQuote, readGroup } from '../../apps/desktop/main/quotes'
import { pageDays, groupDays } from '../../apps/desktop/renderer/quotes/groupDays'
import { interval, latestCommon } from '../../apps/desktop/renderer/quotes/watchDays'
import { dayChange } from '../../apps/desktop/renderer/quotes/priceChange'

const symbols = ['600321.SH', '300123.SZ', '600003.SH', '000001.SZ', '601001.SH']
const dates = Array.from({ length: 75 }, (_, i) =>
  new Date(Date.UTC(2026, 11, 31 - i)).toISOString().slice(0, 10),
)
  .filter(d => quoteSession(d) === true)
  .slice(0, 30)
  .reverse()

function page(series: (number | null)[][], code?: string, at = '2027-01-04T09:31:00+08:00'): QuoteGroup {
  const requestedAt = Date.parse(at),
    receivedAt = requestedAt + 30,
    checkedAt = receivedAt + 10
  const timing = { requestedAt, clock: () => checkedAt }
  const data = series
    .flatMap((prices, i) =>
      prices.flatMap((last, k) => {
        if (last === null) return []
        const symbol = symbols[i].slice(-2).toLowerCase() + symbols[i].slice(0, 6)
        return [
          {
            ...(series.length > 1 ? { symbol } : {}),
            date: dates[k],
            last,
            low: last,
            high: last,
            open: last,
          },
        ]
      }),
    )
    .reverse()
  const reply = { ok: true, endpoint: 'quote', ...(code ? { code } : {}), data }
  if (series.length === 1) {
    const result = readQuote(reply, symbols[0], receivedAt, timing)
    if (!result.ok) throw Error(result.issue)
    return { requestedAt, receivedAt, checkedAt, rows: [{ symbol: symbols[0], quote: result.quote }] }
  }
  const result = readGroup(reply, symbols.slice(0, series.length), receivedAt, timing)
  if (!result.ok) throw Error(result.issue)
  return result.group
}

it.each([undefined, '600321', 'sh600321'])(
  'single response %s excludes its Shanghai day across midnight and keeps exact fen',
  code => {
    const sample = page(
      [[...Array(26).fill(null), 200, 200.01, 199.99, 99]],
      code,
      '2026-12-31T23:59:59.995+08:00',
    )
    const strip = pageDays(sample)
    expect(strip.outside).toBe(1)
    expect(strip.days.map(d => d.date)).toEqual(dates.slice(-4, -1))
    const result = interval(strip, { start: 0, end: 2 })
    expect(result.rows[0].points).toEqual([0, 1 / 20000, -1 / 20000])
    expect(result.peak).toBe(1 / 20000)
    expect(dayChange(result.rows[0].last!, result.rows[0].first!)).toBe('−0.01%')
    expect(() => groupDays(sample)).toThrow()
    sample.rows[0].quote!.evidence.groupSize = 2
    expect(() => pageDays(sample)).toThrow()
  },
)

it('compares latest complete endpoints even with a wholly absent middle session and an incomplete last day', () => {
  const group = page([
    [43.5, null, 43.5, 45],
    [18, null, 18, null],
  ])
  const strip = pageDays(group)
  expect(latestCommon(strip)).toEqual({ start: 0, end: 2 })
  expect(interval(strip, latestCommon(strip)!)).toMatchObject({
    paired: 2,
    peak: 0,
    common: 2,
    rows: [
      { gap: 1, points: [0, null, 0] },
      { gap: 1, points: [0, null, 0] },
    ],
  })
  group.rows[1].quote = null
  const partial = pageDays(group)
  expect(latestCommon(partial)).toBeNull()
  expect(interval(partial, { start: 0, end: 3 }).rows[1]).toEqual({
    symbol: symbols[1],
    prices: [null, null, null, null],
    points: [null, null, null, null],
    first: null,
    last: null,
    gap: 4,
  })
  group.rows[0].quote!.evidence.identity = 'request-only'
  expect(() => pageDays(group)).toThrow()
})

it('rejects reversed, zero, out-of-bounds and non-integer endpoints without clamping', () => {
  const strip = pageDays(page([[3, 4, 5]]))
  for (const [start, end] of [
    [-1, 1],
    [0.5, 1],
    [1, 1.5],
    [0, 3],
    [2, 0],
    [0, 0],
    [1, NaN],
    [Infinity, 2],
  ])
    expect(() => interval(strip, { start, end })).toThrow()
})

it('checks every pair of a 30-day five-code response against independent exact cents and gaps', () => {
  const cents = symbols.map((_, j) =>
    dates.map((_, i) =>
      i === 9 || (j + 1) * 7 === i || (j === 3 && i > 17) || (j === 4 && i < 6)
        ? null
        : 12000 + j * 1100 + ((i * 17 * (j + 1)) % 137) - 65,
    ),
  )
  const input = page(cents.map(rr => rr.map(c => (c === null ? null : c / 100))))
  const copy = structuredClone(input)
  const strip = pageDays(input)
  expect(strip.days.map(d => d.date)).toEqual(dates)
  let checked = 0
  for (let start = 0; start < 29; ++start) {
    for (let end = start + 1; end < 30; ++end) {
      const result = interval(strip, { start, end })
      const slots = cents.map(r => r.slice(start, end + 1))
      const changes = slots.map(points =>
        points.map(p => (p === null || points[0] === null ? null : (p - points[0]) / points[0])),
      )
      expect(result.peak).toEqual(Math.max(...changes.flat().map(p => Math.abs(p ?? 0))))
      expect(result.rows.map(r => [r.symbol, r.gap, r.points])).toEqual(
        slots.map((r, i) => [symbols[i], r.length - r.filter(Boolean).length, changes[i]]),
      )
      expect(result.common).toBe(slots[0].filter((_, i) => slots.every(r => r[i] !== null)).length)
      expect(result.paired).toBe(slots.filter(r => r[0] !== null && r.at(-1) !== null).length)
      checked++
    }
  }
  expect(checked).toBe(435)
  expect(input).toEqual(copy)
})
