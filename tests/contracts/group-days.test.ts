import { expect, it } from 'vitest'
import { quoteSession, type QuoteGroup } from '@stock/contracts'
import { readGroup } from '../../apps/desktop/main/quotes'
import { groupDays } from '../../apps/desktop/renderer/quotes/groupDays'
import { dayChange } from '../../apps/desktop/renderer/quotes/priceChange'

const symbols = ['600321.SH', '300123.SZ', '600003.SH', '000001.SZ', '601001.SH']
type Rows = [string, number][]
function check(rows: Rows[], at = '2027-01-04T08:00:00+08:00', delay = 30) {
  const requestedAt = Date.parse(at),
    now = requestedAt + delay
  const result = readGroup(
    {
      ok: true,
      endpoint: 'quote',
      data: rows.flatMap((r, i) =>
        r.map(([date, last]) => ({
          symbol: symbols[i].slice(-2).toLowerCase() + symbols[i].slice(0, 6),
          date,
          last,
          open: last,
          high: last,
          low: last,
        })),
      ),
    },
    symbols.slice(0, rows.length),
    now,
    { requestedAt, clock: () => now + 1 },
  )
  if (!result.ok) throw Error('fixture ' + result.issue)
  return result.group
}
const x: Rows = [
  ['2027-01-04', 22],
  ['2026-12-31', 20],
  ['2026-12-30', 19],
  ['2026-12-28', 21],
]
const y: Rows = [
  ['2026-12-30', 25],
  ['2026-12-28', 25],
]
const z: Rows = [
  ['2026-12-31', 14],
  ['2026-12-30', 14],
  ['2026-12-28', 14],
]
const all = () =>
  check([
    x,
    y,
    [],
    z,
    [
      ['2026-12-31', 8],
      ['2026-12-30', 10],
    ],
  ])

it('keeps absent tickers, all-empty days, price direction and calendar gaps distinct', () => {
  const input = all()
  const copy = structuredClone(input)
  const strip = groupDays(input)
  expect(strip).toMatchObject({
    before: '2027-01-04',
    expected: '2026-12-31',
    common: 0,
    comparable: 0,
    outside: 1,
    unknown: 0,
    older: 0,
  })
  expect(strip.days.map(d => d.date)).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31'])
  expect(strip.days[1].counts.missing).toBe(5)
  expect(strip.days[2].counts).toEqual({ up: 0, down: 0, flat: 0, noBase: 4, missing: 1 })
  const last = strip.days.at(-1)!
  expect(last.prior).toBe('2026-12-30')
  expect(last.cells.map(c => c.symbol)).toEqual(symbols)
  expect(last.cells.map(c => c.state)).toEqual(['up', 'missing', 'missing', 'flat', 'down'])
  expect(last.cells.map(c => c.base)).toEqual([19, 25, null, 14, 10])
  expect(last.cells.map(c => c.bar?.last ?? null)).toEqual([20, null, null, 14, 8])
  expect(input).toEqual(copy)
  expect(groupDays(check([x, z]))).toMatchObject({ common: 3, comparable: 1 })
})
it('uses the Shanghai request day exclusively, including cross-year and cross-midnight replies', () => {
  const first = check([x, y], '2026-12-31T23:59:59.999+08:00', 4 * 86400000 + 1)
  expect(groupDays(first)).toMatchObject({ before: '2026-12-31', outside: 2, expected: '2026-12-30' })
  expect(groupDays(first).days.at(-1)?.date).toBe('2026-12-30')
  const row = check([[['2027-01-04', 18]], []])
  expect(groupDays(row).days).toEqual([])
  const cross = groupDays(check([x, z], '2027-01-05T00:00:00+08:00'))
  expect(cross.days.at(-1)?.prior).toBe('2026-12-31')
  expect(cross.days.at(-1)?.cells[0].base).toBe(20)
})
it('never infers a trading day where the project schedule does not reach', () => {
  const input = check([
    [
      ['2025-01-02', 17],
      ['2024-12-31', 19],
    ],
    [['2024-12-30', 14]],
  ])
  const d = groupDays(input)
  expect(d.unknown).toBe(2)
  expect(d.days).toHaveLength(1)
  expect(d.days[0].prior).toBeNull()
  expect(d.days[0].cells[0].state).toBe('noBase')
})
it('compares integer fen and rounds exact half basis points once', () => {
  expect(dayChange(20.01, 20)).toBe('+0.05%')
  expect(dayChange(8.01, 8)).toBe('+0.13%')
  expect(dayChange(7.99, 8)).toBe('−0.13%')
  expect(dayChange(11, 11)).toBe('0.00%')
  expect(dayChange(1000.01, 1000)).toBe('涨幅不足 0.01%')
  expect(dayChange(999.99, 1000)).toBe('跌幅不足 0.01%')
  expect(dayChange(12.21, 11.21)).toBe('+8.92%')
  expect(() => dayChange(2.001, 1)).toThrow()
})
const edits: [string, (g: QuoteGroup) => void][] = [
  ['mixed times', g => g.rows[1].quote!.evidence.requestedAt++],
  ['different receipt', g => g.rows[0].quote!.receivedAt++],
  ['different check', g => g.checkedAt++],
  ['partial identity', g => (g.rows[1].quote!.evidence.identity = 'request-only')],
  ['merged cache', g => (g.rows[3].quote!.evidence.groupSize = 2)],
  ['wrong market', g => (g.rows[0].symbol = '600321.SZ')],
  ['mismatched quote', g => (g.rows[0].quote!.symbol = symbols[1])],
  ['duplicate', g => (g.rows[2].symbol = symbols[0])],
  ['duplicate bar', g => (g.rows[1].quote!.bars[1].date = '2026-12-30')],
  ['sub fen', g => (g.rows[3].quote!.bars[0].last = 3.001)],
  ['empty', g => (g.rows[1].quote!.bars = [])],
  ['clock', g => (g.requestedAt = g.receivedAt + 1)],
]
it.each(edits)('refuses %s', (_label, edit) => {
  const group = all()
  edit(group)
  expect(() => groupDays(group)).toThrow()
})
const sessions = Array.from({ length: 124 }, (_, i) =>
  new Date(Date.UTC(2026, 11, 31 - i)).toISOString().slice(0, 10),
).filter(d => quoteSession(d))
it.each(Array.from({ length: 32 }, (_, n) => n))(
  'matches an independent union and previous-session check, mask %i',
  seed => {
    const rows = symbols
      .slice(0, 2 + (seed % 4))
      .map((_, j) =>
        sessions
          .flatMap((d, i): Rows =>
            (i * 31 + j * 89 + seed * 7) % 17 < j + 4 ? [] : [[d, 20 + ((seed + j + i) % 9)]],
          )
          .slice(0, 30),
      )
    const strip = groupDays(check(rows))
    const want = sessions.filter(d => rows.some(r => r.some(([s]) => s === d)))
    const index = sessions.indexOf(want[0])
    const expected = sessions.slice(index, index + 30).reverse()
    expect(strip.days.map(d => d.date)).toEqual(expected)
    expect(strip.older).toBe(rows.flat().filter(([d]) => d < expected[0]).length)
    for (const day of strip.days) {
      const yesterday = sessions[sessions.indexOf(day.date) + 1]
      expect(day.prior).toBe(yesterday)
      expect(day.cells.map(c => [c.bar?.last ?? null, c.base])).toEqual(
        rows.map(r => [day.date, yesterday].map(d => r.find(v => v[0] === d)?.[1] ?? null)),
      )
      expect(Object.values(day.counts).reduce((a, b) => a + b, 0)).toBe(rows.length)
    }
  },
)
