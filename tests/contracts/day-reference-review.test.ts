import { describe, expect, it } from 'vitest'
import { readQuote } from '../../apps/desktop/main/quotes'
import {
  amount,
  reviewReferences,
  ratioResult,
  type RawDays,
  type AdjustmentDays,
} from '../../apps/desktop/renderer/quotes/dayReferenceReview'

const symbol = '600000.SH'
const now = Date.parse('2026-10-20T03:20:00Z')
const d1 = '2026-10-19',
  d2 = '2026-10-16',
  d3 = '2026-10-15',
  d4 = '2026-10-13'
const price = { open: 110000, low: 100000, high: 120000, close: 112000, prior: 110000 }
const info = {
  symbol,
  source: 'moneytree' as const,
  rows: 4,
  rejected: 0,
  today: 0,
  earlier: 0,
  sample: null,
}
const raw: RawDays = {
  ...info,
  file: 'origin',
  requestedAt: now + 1,
  receivedAt: now + 2,
  checkedAt: now + 3,
  days: [
    { ...price, date: d1, prior: 100000 },
    { ...price, date: d2, close: 110000 },
    { ...price, date: d3, close: 110000 },
    { ...price, date: d4, prior: null },
  ],
}
const adj: AdjustmentDays = {
  ...info,
  file: 'factor',
  requestedAt: now + 4,
  receivedAt: now + 5,
  checkedAt: now + 6,
  days: [
    { date: d1, factor: '1.1000' },
    { date: d2, factor: '1' },
    { date: d3, factor: '1.00' },
    { date: d4, factor: '1' },
  ],
}
const endpoint = {
  ok: true,
  endpoint: 'quote',
  data: [d1, d2, '2026-10-14'].map(date => ({
    date,
    open: '11',
    high: '12',
    low: '10',
    last: '11.20',
    volume: '12',
    amount: '30',
    turnover: '0.4',
  })),
}
function input() {
  const result = readQuote(endpoint, symbol, now)
  if (!result.ok) throw Error('test symbol')
  return result.quote
}
describe('原价昨收分开核对', () => {
  it('前一开市日跨周末，缺行与缺因子都不向前找，分清两种价格', () => {
    const q = input()
    const frozen = JSON.stringify([q, raw, adj])
    const { results, counts } = reviewReferences(q, raw, adj)
    expect(results[0]).toMatchObject({
      reference: 'different',
      ratio: 'same',
      adjusted: 100000,
      previous: { date: d2, close: 110000 },
      sameDate: 'same',
    })
    expect(results[1]).toMatchObject({ sameDate: 'different', reference: 'same', ratio: 'same' })
    expect(results[2]).toMatchObject({
      expectedDate: '2026-10-14',
      previous: null,
      ratio: 'missing',
      reference: 'missing',
      before: null,
    })
    expect(counts).toEqual({
      eligible: 4,
      absent: 1,
      different: 1,
      same: 1,
      missing: 2,
      aligned: 1,
      mismatch: 1,
      unpaired: 2,
      onlyQuote: 1,
      factorDates: 4,
      factorOnly: 0,
      exact: 2,
      rounded: 0,
      apart: 0,
      unchecked: 2,
    })
    expect(reviewReferences(q, raw).counts).toMatchObject({
      exact: 0,
      rounded: 0,
      apart: 0,
      unchecked: 4,
      factorDates: 0,
    })
    const changed = {
      ...adj,
      days: [adj.days[0], { date: d3, factor: '1' }, { date: '2026-10-14', factor: '1' }, adj.days[3]],
    }
    expect(reviewReferences(q, raw, changed).counts).toMatchObject({
      exact: 0,
      factorDates: 3,
      factorOnly: 1,
    })
    expect(JSON.stringify([q, raw, adj])).toBe(frozen)
  })
  it('不把假期前后的自然日、缺失昨收和不完整历史当作相等', () => {
    const q = input()
    const base = {
      ...raw,
      rows: 2,
      days: [
        { ...price, date: '2026-10-08', prior: null },
        { ...price, date: '2026-09-30' },
      ],
    }
    const { results } = reviewReferences(q, base)
    expect(results[0].previous?.date).toBe('2026-09-30')
    expect(results[0].reference).toBe('missing')
    expect(results[1].expectedDate).toBe('2026-09-29')
    expect(
      reviewReferences(q, { ...base, days: [{ ...price, date: '2025-01-02' }], rows: 1 }).results[0]
        .expectedDate,
    ).toBeNull()
  })
  it('比较四价，收盘相同也可能存在日内差异，与涨跌参考分开', () => {
    const q = input()
    q.bars[0].high = 12.01
    expect(reviewReferences(q, raw).results[0]).toMatchObject({
      sameDate: 'different',
      comparedClose: 11.2,
    })
  })
  it('计算按精确整数比，分清完全相同、到分相同、仍有差异和无法核对', () => {
    expect(ratioResult(110000, 110000, '1.1', '1.10000')).toEqual({ ratio: 'same', adjusted: 110000 })
    expect(ratioResult(100100, 100050, '1', '1')).toEqual({ ratio: 'rounds', adjusted: 100100 })
    expect(ratioResult(100100, 100049, '1', '1')).toEqual({ ratio: 'apart', adjusted: 100000 })
    expect(ratioResult(null, 120000, '4', '6')).toEqual({ ratio: 'missing', adjusted: 80000 })
    expect(ratioResult(100000, 100000, '1.000000000001', '1')).toEqual({
      ratio: 'rounds',
      adjusted: 100000,
    })
    expect(ratioResult(100000, 100000, '9999999999.999999999999', '9999999999.999999999998')).toEqual({
      ratio: 'rounds',
      adjusted: 100000,
    })
    expect(ratioResult(100000, 100000, '9999999999', '0.000000000001').adjusted).toBeNull()
    for (const x of ['0', '-3', '.2', '1e2', '1.1234567890123'])
      expect(() => ratioResult(null, 10, x, '1')).toThrow()
    expect([amount(110001), amount(null), amount(110000), amount(-3000)]).toEqual([
      '11.0001',
      '—',
      '11.00',
      '-0.30',
    ])
  })
  it('代码、范围、时序与文件顺序不符时阻止拼接', () => {
    const q = input()
    for (const bad of [
      { ...raw, symbol: '000001.SZ' },
      { ...raw, receivedAt: now },
      { ...raw, checkedAt: now - 1 },
      { ...raw, rows: 3 },
      { ...raw, days: [...raw.days].reverse() },
    ])
      expect(() => reviewReferences(q, bad)).toThrow()
    expect(() => reviewReferences(q, raw, { ...adj, requestedAt: raw.checkedAt - 1 })).toThrow()
    expect(() => reviewReferences(q, raw, { ...adj, symbol: '600667.SH' })).toThrow()
  })
})
