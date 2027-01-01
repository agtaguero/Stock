import { describe, it, expect } from 'vitest'
import type { SessionStock, OnlineQuote } from '@stock/contracts'
import { originalHeader, readDayFile } from '../../apps/desktop/main/dayReference'
import { readQuote } from '../../apps/desktop/main/quotes'
import { compareUnits, hundredths } from '../../apps/desktop/renderer/quotes/quoteUnits'
import {
  diagnose,
  formatUnits,
  historyPairs,
  tablePair,
  precisionCounts,
  rangeCounts,
} from '../../apps/desktop/renderer/quotes/activityPrecision'
import { reviewReferences, type RawDays } from '../../apps/desktop/renderer/quotes/dayReferenceReview'

const at = Date.parse('2026-10-20T02:00:00Z')
const symbol = '600000.SH',
  day = '2026-10-19'
const stock: SessionStock = {
  symbol,
  openFen: 1100,
  highFen: 1200,
  lowFen: 1000,
  closeFen: 1100,
  priorFen: 1050,
  shares: 1149,
  amountFen: 1210099,
}
function first(volume: unknown = '11', amount: unknown = '12101'): OnlineQuote {
  const r = readQuote(
    {
      ok: true,
      endpoint: 'quote',
      data: [day, '2026-10-16', '2026-10-15', '2026-10-14'].map(date => ({
        date,
        open: '11',
        high: '12',
        low: '10',
        last: '11',
        volume,
        amount,
      })),
    },
    symbol,
    at,
  )
  if (!r.ok) throw Error('primary')
  return r.quote
}
async function other(fields = ['11.49,12.10099', '11.50,12.101', '10.5,12.10050', ',']) {
  const csv = [
    originalHeader,
    ...fields.map(
      (s, i) =>
        symbol +
        ',' +
        ['20261019', '20261016', '20261015', '20261014'][i] +
        ',11,12,10,11,10.50,0.5,4.76,' +
        s,
    ),
  ].join('\n')
  const r = await readDayFile(
    csv,
    { symbol, file: 'origin' },
    at + 2,
    { requestedAt: at + 1, clock: () => at + 3 },
    new AbortController().signal,
  )
  if (!r.ok || r.history.file !== 'origin') throw Error('secondary')
  return r.history
}

describe('手、千元与股、分', () => {
  it.each([
    ['4.0100,0.0000100', 401, 1],
    ['0,0', 0, 0],
    [',', null, null],
    ['1.001,12.000001', 'invalid', 'invalid'],
    ['-1,0.01', 'invalid', 1000],
    ['90071992547409.91,90071992547.40991', Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
    ['90071992547409.92,90071992547.40992', 'invalid', 'invalid'],
    ['0.99,', 99, null],
  ] as const)('按文件字段无损转换 %s', async (fields, shares, amountFen) => {
    const raw = await other([fields])
    expect(raw.days[0]).toMatchObject({ date: day, shares, amountFen })
    expect(reviewReferences(first(), raw).counts.aligned).toBe(1)
  })
  it('首家原始字符串先核对精度，无法往返的数量不能假装为整数，零仍可读', () => {
    const row = first('99999999999999.99999999', '999999999999999.99').bars[0]
    expect(row).toMatchObject({ lots: null, amount: null })
    expect(first('00000.00000000', '001.23000000').bars[0]).toMatchObject({ lots: 0, amount: 1.23 })
    expect(hundredths(17.97)).toBe(1797)
    expect(hundredths(10.001)).toBe('invalid')
    expect(hundredths(1e-8)).toBe('invalid')
    expect(hundredths(Number.MAX_SAFE_INTEGER)).toBe('invalid')
    expect(compareUnits(123, 1.2300000000000002)).toBe('精度不同')
    expect(compareUnits(0, 0)).toBe('相同')
    expect(compareUnits(123, null)).toBe('缺项')
  })
  it('大数与不足一元的显示不以浮点数除法换算', () => {
    expect(formatUnits(Number.MAX_SAFE_INTEGER, 5)).toBe('90,071,992,547.40991')
    expect(formatUnits(1, 5)).toBe('0.00001')
    expect(formatUnits(-50, 2, 2)).toBe('−0.50')
    expect(formatUnits(100, 2)).toBe('1')
    expect(formatUnits(290, 2, 2)).toBe('2.90')
    expect(formatUnits(123456789)).toBe('123,456,789')
    expect(formatUnits('invalid')).toContain('精度')
    expect(formatUnits(null)).toBe('缺项')
  })
})
describe('先算发财树减主日线，再试整手或整元', () => {
  it.each([
    [100, 100, 0, 'same'],
    [100, 101, 1, 'both'],
    [100, 149, 49, 'both'],
    [100, 150, 50, 'cut'],
    [100, 199, 99, 'cut'],
    [200, 150, -50, 'round'],
    [200, 149, -51, 'neither'],
    [200, 100, -100, 'neither'],
    [101, 102, 1, 'neither'],
    [100, 200, 100, 'neither'],
    [0, 0, null, 'zero'],
    [0, 100, null, 'zero'],
    [0, null, null, 'missing'],
    [null, 12, null, 'missing'],
    ['invalid', 1, null, 'invalid'],
    [1.1, 1, null, 'invalid'],
    [5, -3, null, 'invalid'],
    [9007199254740900, 9007199254740991, 91, 'cut'],
  ] as const)('%s 对 %s', (first, file, delta, outcome) =>
    expect(diagnose(first, file)).toEqual({
      first: first === 1.1 ? 'invalid' : first,
      file: file === -3 ? 'invalid' : file,
      delta,
      outcome,
    }),
  )
  it('由取整公式独立穷举余数与两侧目标，含非整数手或元', () => {
    let total = 0
    for (let b = 100; b < 500; b++)
      for (let a = 1; a <= 600; a++) {
        const cut = Math.floor(b / 100) * 100 === a
        const rounded = Math.round(b / 100) * 100 === a
        const expected =
          a === b ? 'same' : cut ? (rounded ? 'both' : 'cut') : rounded ? 'round' : 'neither'
        if (diagnose(a, b).outcome !== expected) throw Error(a + ' / ' + b)
        total++
      }
    expect(total).toBe(240000)
  })
  it('一日收盘表和个股历史得到同一份对照，缺项不减分母', async () => {
    const raw = await other(),
      q = first()
    const copy = JSON.stringify([q, raw])
    const rows = historyPairs(q, raw)
    expect(rows.map(r => r.date)).toEqual(q.bars.map(b => b.date))
    expect(rows[0]).toEqual(tablePair(stock, day, q))
    expect(rows[0]).toMatchObject({ prices: true, primary: 'inside', secondary: 'inside' })
    expect(precisionCounts(rows, 'volume')).toEqual({
      same: 0,
      both: 1,
      cut: 1,
      round: 1,
      neither: 0,
      missing: 1,
      invalid: 0,
      zero: 0,
      higher: 2,
      lower: 1,
      large: 0,
      comparable: 3,
    })
    expect(precisionCounts(rows, 'amount')).toEqual({
      same: 1,
      both: 0,
      cut: 0,
      round: 2,
      neither: 0,
      missing: 1,
      invalid: 0,
      zero: 0,
      higher: 0,
      lower: 2,
      large: 0,
      comparable: 3,
    })
    expect(rangeCounts(rows, 'primary')).toEqual({ inside: 4, outside: 0, unknown: 0 })
    expect(rangeCounts(rows, 'secondary')).toEqual({ inside: 3, outside: 0, unknown: 1 })
    expect(JSON.stringify([q, raw])).toBe(copy)
  })
  it('两家各用自己的高低价，交叉相乘包含端点，差一分越界，缺量缺额时不估算', async () => {
    const raw = await other(['100,1', '100,1.2', '100,1.20001', '0,0'])
    const a = await other(['1,1.00000', '1,1.20000', '1,1.20001', '0,0'])
    a.days[0].high = 121000
    const rows = historyPairs(first('1', '999.99'), a)
    expect(rows.map(x => x.primary)).toEqual(['outside', 'outside', 'outside', 'outside'])
    expect(rows.map(x => x.secondary)).toEqual(['inside', 'inside', 'outside', 'unknown'])
    expect(rows[0].prices).toBe(false)
    expect(precisionCounts(rows, 'amount')).toMatchObject({ large: 2, higher: 3, zero: 1 })
    expect(rangeCounts(historyPairs(first(), raw), 'secondary').outside).toBe(3)
  })
  it('缺口按日期对齐，排除同日稍早的实时报价和不完整活动字段', async () => {
    const raw = await other(['1.201,', '0,0.5', '1,2', '2,2'])
    const q = first()
    q.bars.splice(1, 1)
    q.bars.unshift({ ...q.bars[0], date: '2026-10-20' })
    const rows = historyPairs(q, raw)
    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatchObject({
      volume: { outcome: 'invalid' },
      amount: { outcome: 'missing' },
      secondary: 'unknown',
    })
    expect(rows[1].date).toBe('2026-10-15')
    expect(tablePair(stock, '2026-10-20', q)).toBeNull()
  })
  it('同一交易日须唯一，不能用另一市场、刷新前旧档、前复权或另一服务', async () => {
    const raw = await other(),
      q = first()
    expect(tablePair(stock, day)).toBeNull()
    for (const mixed of [
      { ...q, symbol: '000001.SZ' },
      { ...q, evidence: { ...q.evidence, source: 'other' } },
      { ...q, evidence: { ...q.evidence, basis: 'adjusted' } },
      { ...q, bars: [q.bars[0], ...q.bars] },
      { ...q, receivedAt: at - 1 },
    ] as OnlineQuote[]) {
      expect(historyPairs(mixed, raw)).toEqual([])
      expect(tablePair(stock, day, mixed)).toBeNull()
    }
    for (const r of [
      { ...raw, source: 'other' },
      { ...raw, file: 'factor' },
      { ...raw, requestedAt: at - 1 },
      { ...raw, days: [raw.days[0], ...raw.days] },
    ] as RawDays[])
      expect(historyPairs(q, r)).toEqual([])
  })
})
