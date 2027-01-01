import { amountScales } from '../platform/amount-scales'
import { expect, it, describe, afterEach, vi } from 'vitest'
import { activityUnits } from '@stock/contracts'
import { QuoteReader, readQuote } from '../../apps/desktop/main/quotes'
import {
  amountBounds,
  amountBand,
  activityGap,
  dayActivity,
} from '../../apps/desktop/renderer/quotes/dayActivity'

const today = Date.parse('2026-04-16T00:00:00+08:00')
const stamp = today + 123
const symbol = '600667.SH'
const data = {
  timestamp: [today - 172800000, today - 86400000, today],
  open: [10, 10, 10],
  high: [11, 11, 11],
  low: [9, 9, 9],
  close: [10, 10, 10],
  volume: [12300, 145, 90000],
  amount: [123000, 145000, 900000],
}
afterEach(() => vi.useRealTimers())
it('展示原数差额时保留符号和末位，不将缺失或零值当作相同', () => {
  expect(activityGap(100, 100.00000001)).toBe('+0.00000001')
  expect(activityGap(100, 99.9)).toBe('−0.1')
  expect(activityGap(100, 82)).toBe('−18')
  expect(activityGap(100, 100)).toBe('0')
  for (const value of [null, 0, 1e-10]) expect(activityGap(value, 0)).toBe('—')
})
async function fixture(overrides: Record<string, unknown> = {}) {
  const first = readQuote(
    {
      ok: true,
      endpoint: 'quote',
      data: ['2026-04-16', '2026-04-15', '2026-04-14', '2026-04-13'].map((date, i) => ({
        date,
        open: 10,
        high: 11,
        low: 9,
        last: i === 2 ? 10.01 : 10,
        volume: [900, 145, 123, 1][i],
        amount: [900000, 145000, 123000, 1000][i],
      })),
    },
    symbol,
    stamp,
  )
  vi.useFakeTimers({ now: stamp + 1 })
  const second = await new QuoteReader(async () =>
    Response.json({ code: 200, data: { ...data, ...overrides } }),
  ).reference(symbol)
  if (!first.ok || !second.ok) throw Error('fixture not accepted')
  const { quote } = first
  const { history } = second
  return { quote, history, report: dayActivity(quote, history)! }
}
describe('两家日线的量额复核', () => {
  it('互核不改变成交量单位，独立计算原数、100 倍、金额和第一家自己的区间', async () => {
    const {
      report: { rows, summary },
      history,
    } = await fixture({ contact: 'PRIVATE', prev_close: [0, 1, 2] })
    expect(JSON.stringify(history)).not.toMatch(/PRIVATE|prev_close/)
    expect(rows.map(r => [r.date, r.direct, r.scaled, r.cash, r.bounds, r.pricesMatch])).toEqual([
      ['2026-04-15', 'same', 'different', 'same', 'inside', true],
      ['2026-04-14', 'different', 'same', 'same', 'inside', false],
    ])
    expect(summary).toMatchObject({
      paired: 2,
      priceMatches: 1,
      single: 1,
      skipped: 1,
      direct: { same: 1 },
      scaled: { same: 1 },
      cash: { same: 2 },
      bounds: { inside: 2 },
      fullPairs: 2,
    })
    expect(JSON.stringify(summary)).not.toMatch(/2026-|123000|145000/)
  })
  it('小于 1 手或 1 元依旧不是相等，临界点按十进制比较', async () => {
    const {
      report: { rows },
    } = await fixture({ volume: [12200, 14599.99, 1], amount: [122999.00000001, 145001, 1] })
    expect(rows.map(r => [r.scaled, r.cash])).toEqual([
      ['small', 'different'],
      ['different', 'small'],
    ])
    const t = await fixture({ volume: [12300.01, 14400, 1], amount: [123000.00000001, 144999, 1] })
    expect(t.report.rows.map(r => [r.scaled, r.cash])).toEqual([
      ['different', 'different'],
      ['small', 'small'],
    ])
  })
  it('缺列、错长、错类型和异常精度不破坏已有四价，也不用别日记录补齐', async () => {
    for (const col of [null, [], [145, 0], {}, [-1, 1e-9, 3], ['1', false, 0]]) {
      const {
        report: { summary },
      } = await fixture({ volume: col })
      expect(summary).toMatchObject({
        paired: 2,
        priceMatches: 1,
        fullPairs: 0,
        scaled: { missing: 2 },
        cash: { same: 2 },
      })
    }
    const { report } = await fixture({ amount: [0, null, 1], volume: [-1, 0, 0] })
    expect(report.summary).toMatchObject({
      scaled: { missing: 1, zero: 1 },
      cash: { zero: 1, missing: 1 },
      fullPairs: 0,
    })
  })
  it('错证券、时序倒退、价格表错序或量额日期不合都不能配对错行', async () => {
    const { quote, history } = await fixture()
    expect(dayActivity(quote, { ...history, symbol: '000001.SZ' })).toBeNull()
    expect(dayActivity(quote, { ...history, requestedAt: 0 })).toBeNull()
    expect(dayActivity(quote, { ...history, bars: [...history.bars, history.bars[1]] })).toBeNull()
    for (const bad of [undefined, history.activity!.slice(1), [...history.activity!].reverse()]) {
      expect(dayActivity(quote, { ...history, activity: bad })?.summary).toMatchObject({
        layout: false,
        fullPairs: 0,
        cash: { missing: 2 },
        direct: { missing: 2 },
      })
    }
  })
  it('只核对第一家的整手与元，临界价不经四舍五入', () => {
    const test = (lots: number | null, amount: number | null, low = 10.01, high = 10.02) =>
      amountBounds({ low, high, lots, amount })
    for (const a of [1001, 1002, 1001.001]) expect(test(1, a)).toBe('inside')
    expect(test(1, 1000.99999999)).toBe('outside')
    expect(test(1, 1002.00000001)).toBe('outside')
    expect(test(0.01, 10.01)).toBe('inside')
    expect(test(1, 10.01)).toBe('outside')
    expect(test(0, 10)).toBe('zero')
    expect(test(1, 0)).toBe('zero')
    expect(test(null, 0)).toBe('missing')
    expect(test(1, null)).toBe('missing')
    expect(test(2, 33, 12, 10)).toBe('missing')
  })
  it('规范化到八位，边界外和文本不参与', () => {
    expect(activityUnits(0.00000001)).toBe(1n)
    expect(activityUnits(0.00000012)).toBe(12n)
    expect(activityUnits(1234567.89012345)).toBe(123456789012345n)
    expect(activityUnits(Number.MAX_SAFE_INTEGER)).toBe(BigInt(Number.MAX_SAFE_INTEGER) * 100000000n)
    for (const x of [
      Number.NaN,
      Infinity,
      -1,
      1e-9,
      Number.MAX_SAFE_INTEGER + 1,
      '10',
      true,
      {},
      null,
      1.00100000001,
    ]) {
      expect(activityUnits(x)).toBeNull()
    }
  })
})

it('金额相对差边界按第一家为分母，不能因接近或换算视为相同', () => {
  expect(
    [0, 0.01, 1, 99.99, 100, 9999, 10000, 1000000].map(d => amountBand(1000000, 1000000 + d)),
  ).toEqual(['same', 'ppm', 'bp', 'bp', 'percent', 'percent', 'large', 'large'])
  expect(amountBand(1, 0)).toBe('zero')
  expect(amountBand(null, 0)).toBe('missing')
  expect(amountBand(1000000, 999900)).toBe('percent')
  const values = [100, 1000, 10000, 100000000]
  expect(
    amountScales(
      values.flatMap(n => [
        { yuan: n, amount: 1 },
        { yuan: 1, amount: n },
      ]),
    ),
  ).toMatchObject({ over: 4, under: 4, firstLarger: [1, 1, 1, 1], secondLarger: [1, 1, 1, 1] })
  expect(
    amountScales([
      { yuan: 16_777_217, amount: 16_777_216 },
      { yuan: 1, amount: 1 },
      { yuan: 0, amount: 4 },
      { yuan: null, amount: 6 },
    ]),
  ).toMatchObject({ over: 0, under: 1, firstToFloat: 1, secondToFloat: 0 })
})
