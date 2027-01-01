import { expect, it } from 'vitest'
import { longSession, type LongHistory } from '@stock/contracts'
import {
  inspectRatios,
  compareCash,
  shown,
  type Boundary,
} from '../../apps/desktop/renderer/quotes/ratioBreaks'

const stamp = Date.parse('2027-01-01T00:00:00+08:00')
const one = '2026-09-30',
  two = '2026-10-08'
type Bar = LongHistory['bars'][number]
function bar(date: string = one, price = 10): Bar {
  return { date, open: price, last: price, high: price, low: price }
}
function history(fwd: boolean, ...bars: Bar[]): LongHistory {
  return {
    scope: 'personal-display',
    symbol: '000001.SZ',
    kind: 'long',
    identity: 'request-only',
    source: 'tickflow-free/klines',
    basisEcho: false,
    basis: fwd ? 'ratio-forward-per-request' : 'unadjusted-per-request',
    requestedAt: stamp,
    receivedAt: stamp,
    checkedAt: stamp,
    stale: false,
    cacheSeconds: null,
    degraded: false,
    bars,
  }
}
function pair(a: number, b = 10, price = 10, later = price) {
  return inspectRatios(
    history(false, bar(two, later), bar(one, price)),
    history(true, bar(two, b), bar(one, a)),
  ).rows[0]
}
function price(row: Boundary, amount: string, per: 'share' | 'ten' = 'share') {
  const v = compareCash(row, amount, per)
  if (!v.match) throw Error(v.error)
  return v
}

it('accepts adjacent sessions across a closure/weekend and never crosses missing sessions', () => {
  const after = '2026-10-09',
    fourth = '2026-10-12',
    fifth = '2026-10-13',
    sixth = '2026-10-14'
  const raw = history(false, ...[sixth, fifth, after, two, one].map(d => bar(d)))
  const fwd = history(true, ...[sixth, two, one].map(d => bar(d)))
  const r = inspectRatios(raw, fwd)
  expect(r.counts).toEqual({ gap: 4, mixed: 0, rise: 0, fall: 0, near: 1 })
  expect(r.rows.map(x => [x.earlier.date, x.later.date])).toEqual([
    [fifth, sixth],
    [fourth, fifth],
    [after, fourth],
    [two, after],
    [one, two],
  ])
  expect(r.rows[0].earlier).toMatchObject({ type: 'missing', issue: '复权缺行' })
  expect(r.rows[1].earlier).toMatchObject({ type: 'missing', issue: '两边缺行' })
  expect(compareCash(r.rows[0], '0.1', 'share').error).toBeTruthy()
  const acrossGap = inspectRatios(
    history(false, bar(after), bar(one)),
    history(true, bar(after), bar(one, 9.91)),
  )
  expect(acrossGap.counts.gap).toBe(2)
  expect(acrossGap.counts.rise).toBe(0)
  const weekend = inspectRatios(
    history(false, bar(fourth), bar(after)),
    history(true, bar(fourth), bar(after, 9.91)),
  )
  expect(weekend.counts.rise).toBe(1)
})
it('rejects mismatches, invalid or unsorted prices, and excludes today by the earlier request', () => {
  const raw = history(false, bar(two), bar(one))
  const forward = history(true, bar(two), bar(one))
  for (const x of [
    raw,
    { ...forward, symbol: '600667.SH' },
    history(true, bar(one), bar(two)),
    history(true, bar(one), bar(one)),
    history(true, bar(two, 0)),
    history(true, bar(two, 1e9)),
    history(true, bar(two, 1e-7)),
    history(true, bar(two, NaN)),
    history(true, bar('2026-10-01')),
    history(true, { ...bar(), last: 11 }),
  ])
    expect(() => inspectRatios(raw, x)).toThrow()
  expect(() => inspectRatios(history(false, bar(two, 10.001)), forward)).toThrow()
  const midday = { ...raw, requestedAt: Date.parse(two + 'T15:59:59Z') }
  expect(inspectRatios(midday, forward).rows).toEqual([])
  expect(inspectRatios(raw, forward).rows).toHaveLength(1)
})
it('uses all four OHLC ratios with strict comparisons at each boundary', () => {
  const raw = history(false, bar(two, 1), bar(one, 1))
  const test = (high: number) =>
    inspectRatios(raw, history(true, { ...bar(two, 1), high }, bar(one, 1))).rows[0]
  for (const p of [1, 1.000000009999, 1.00000001]) expect(test(p).type).toBe('near')
  const mixed = test(1.0000000100000002)
  expect(mixed.type).toBe('mixed')
  expect(compareCash(mixed, '0.1', 'share').error).toBeTruthy()
  const base = { ...bar(one, 10), low: 8, high: 13 }
  const ok = { date: one, open: 5, last: 5, low: 4, high: 6.5 }
  for (const field of ['open', 'last', 'high', 'low']) {
    const a = { ...ok, [field]: ok[field as 'open' | 'last' | 'high' | 'low'] + 0.0002 }
    expect(
      inspectRatios(history(false, bar(two), base), history(true, bar(two, 5), a)).rows[0].type,
    ).toBe('mixed')
  }
  for (const v of [0.999999, 0.999999000001, 1.000000999999, 1.000001])
    expect(pair(1, v).type).toBe('near')
  expect(pair(1, 1.000001000001).type).toBe('rise')
  expect(pair(1, 0.999998999999).type).toBe('fall')
  expect(pair(0.000001, 999999999.99, 999999999.99, 0.01).type).toBe('rise')
})
it('uses a ratio of ratios, not the change in raw price or the old adjusted close', () => {
  const p = pair(4.95, 6, 10, 12)
  const amount = price(p, '1', 'ten')
  expect(amount.match).toBe('both')
  expect(shown(amount.price, 3)).toBe('9.900')
  expect(shown(amount.nearest.difference, 2)).toBe('0.00')
  if (!('implied' in p)) throw Error()
  expect(shown(p.implied, 6)).toBe('9.900000')
  expect(shown(p.equivalent, 6, true)).toBe('+0.100000')
  expect(shown(p.ppm, 4, true)).toBe('≈+10101.0101')
  const fall = pair(5.05, 5)
  if (!('implied' in fall)) throw Error()
  expect(shown(fall.equivalent, 2)).toBe('−0.10')
  expect(price(fall, '0.10').match).toBe('different')
})
it('never rounds the announcement before subtracting it and keeps the micro-yuan tolerance inclusive', () => {
  const v = price(pair(9.905), '0.095')
  expect(v.match).toBe('amount')
  expect(shown(v.rounded, 2)).toBe('9.91')
  expect(shown(v.nearest.difference, 3, true)).toBe('+0.005')
  expect(price(pair(9.91), '0.95', 'ten').match).toBe('rounded')
  expect(price(pair(9.9), '0.95', 'ten').match).toBe('different')
  for (const x of [9.904999, 9.905001]) expect(price(pair(x), '0.095').match).toBe('amount')
  for (const x of [9.90499899, 9.90500101]) expect(price(pair(x), '0.095').match).toBe('different')
  expect(shown({ top: -1n, bottom: 100000000n }, 6)).toBe('负，绝对值不足 0.000001')
  expect(shown({ top: 1099n, bottom: 100n }, 1)).toBe('≈11.0')
})
it('validates personal amounts without coercion or rounding ambiguous text', () => {
  const x = pair(9.36)
  for (const amount of [
    '',
    '.2',
    '1.',
    '1.000000000',
    '0',
    '0.000',
    '00.001',
    '10',
    '10.01',
    '9.9999',
    ' 1',
    '1 ',
    '1\n',
    '1%',
    '０.５',
    '+1',
    '1e-2',
    '4,00',
    '1100000000',
    '-1',
    '0x1',
    1 as unknown as string,
  ]) {
    expect(compareCash(x, amount, 'share').error).toBeTruthy()
  }
  expect(compareCash(x, '1', 'other' as 'share').error).toBeTruthy()
  expect(shown(price(x, '0.00000001', 'ten').perShare, 9)).toBe('0.000000001')
})

it('rechecks isolated gaps for all 63 × 63 pairs of six-day coverages', () => {
  const days = ['2026-09-30', '2026-10-08', '2026-10-09', '2026-10-12', '2026-10-13', '2026-10-14']
  const input = (mask: number) =>
    days
      .filter((_, i) => mask & (1 << i))
      .reverse()
      .map(x => bar(x))
  let total = 0,
    good = 0
  for (let a = 1; a < 64; a++)
    for (let b = 1; b < 64; b++) {
      const row = inspectRatios(history(false, ...input(a)), history(true, ...input(b)))
      const exists = (i: number) => ((a | b) & (1 << i)) > 0
      const from = days.findIndex((_, i) => exists(i))
      const until = days.findLastIndex((_, i) => exists(i))
      let ok = 0
      for (let i = from; i < until; i++) if ((((a & b) >> i) & 3) === 3) ok++
      total += until - from
      good += ok
      expect(row.rows.length).toBe(until - from)
      expect(row.counts.near).toBe(ok)
      expect(row.counts.gap).toBe(until - from - ok)
    }
  expect(good).toBe(5 * 16 * 16)
  expect(total).toBeGreaterThan(16000)
})
it('computes each cash case against an independent integer micro-yuan series', () => {
  for (let d = 1; d <= 120; d++) {
    for (const bias of [-2, -1, 0, 1, 2]) {
      const unit = d * 1000
      const reference = Math.floor((10000000 - unit + 5000) / 10000) * 10000
      for (const expected of [10000000 - unit, reference]) {
        const p = pair((expected + bias) / 1000000)
        const v = price(p, (d / 1000).toFixed(3))
        expect(v.exact.close).toBe(Math.abs(10000000 - unit - (expected + bias)) <= 1)
        expect(v.nearest.close).toBe(Math.abs(reference - (expected + bias)) <= 1)
      }
    }
  }
})
it('processes the entire thousand-day window with shared-scale prices', () => {
  const list = Array.from({ length: 1900 }, (_, i) =>
    new Date(stamp - 86400000 * i).toISOString().slice(0, 10),
  )
    .filter(d => longSession(d))
    .slice(0, 1000)
  const raw = history(false, ...list.map(d => bar(d, 25)))
  const f = history(true, ...list.map((d, i) => bar(d, 25 - 0.5 * Math.floor(i / 200))))
  const v = inspectRatios(raw, f)
  expect(v.counts).toEqual({ gap: 0, mixed: 0, rise: 4, fall: 0, near: 995 })
  expect(v.rows.filter(p => p.type === 'rise').map(p => p.earlier.date)).toEqual(
    [200, 400, 600, 800].map(i => list[i]),
  )
})
