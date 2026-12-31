import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { readQuote } from '../../apps/desktop/main/quotes'
import { BarFileError } from '../../apps/desktop/renderer/quotes/barFile'
import {
  ends,
  fiveLimit,
  fiveHeader,
  parseFive,
  compareFive,
} from '../../apps/desktop/renderer/quotes/fiveMinute'

const bytes = (s: string) => new TextEncoder().encode(s)
const day = '2026-03-27'
const when = (s: string) => Date.parse(s + '+08:00')
const at = when('2026-03-28T12:00:00')
const row = (k = 0, d = day) =>
  [
    d,
    d.replaceAll('-', '') + ends[k].replace(':', '') + '00000',
    'sh.600667',
    '26.1500',
    '26.5700',
    '25.9800',
    '26.2500',
    '300',
    '7875.0000',
    '3',
  ].join(',')
const raw = (lines: string[], header = fiveHeader) => [header, ...lines].join('\r\n') + '\r\n'
const series = ends.map((_, i) => row(i))
const read = (lines: string[], time = at) => parseFive(bytes(raw(lines)), time)

function online(time = at - 2000) {
  const result = readQuote(
    {
      ok: true,
      endpoint: 'quote',
      data: [
        { date: day, open: 26.15, high: 26.57, low: 25.98, last: 26.25, volume: '143' },
        { date: '2026-03-26', open: 26, high: 27, low: 25, last: 26, volume: '50' },
      ],
    },
    '600667.SH',
    time,
  )
  if (!result.ok) throw Error(result.issue)
  return result.quote
}
describe('只在已结束的五分钟区间核对原价', () => {
  it('separates morning, afternoon, data gaps, zero turnover and future intervals', async () => {
    expect(readFileSync('docs/evidence/p19/five-minute-template.csv', 'utf8').trim()).toBe(fiveHeader)
    expect(ends).toHaveLength(48)
    expect(ends.slice(22, 26)).toEqual(['11:25', '11:30', '13:05', '13:10'])
    expect(ends[0]).toBe('09:35')
    expect(ends.at(-1)).toBe('15:00')
    const zero = row(1).replace('26.1500,26.5700,25.9800,26.2500,300,7875.0000', '26,26,26,26,0,0')
    const data = await read([zero, row(0), row(23)], when(day + 'T13:04:59'))
    expect(data.days[0]).toMatchObject({
      due: 24,
      missing: 21,
      empty: 1,
      present: 3,
      shares: 600n,
      amount: 157500000n,
      daily: null,
    })
    expect(data.days[0].slots[0]?.line).toBe(3)
    expect(data.days[0].slots[2]).toBeNull()
    expect(data.days[0].slots[1]?.shares).toBe(0n)
    expect((await read([zero])).days[0]).toMatchObject({ range: null, daily: null, empty: 1 })
    expect((await read([row(24)], when(day + 'T13:05:00'))).days[0].due).toBe(25)
    await expect(read([row(24)], when(day + 'T13:04:59.999'))).rejects.toThrow('尚未结束')
    await expect(read([row(0)], when(day + 'T09:34:59'))).rejects.toThrow('尚未结束')
    expect((await read([row(2), row(5)])).uncertainPeriod).toBe(true)
  })
  it('orders by end, keeps line numbers, four decimals and every intervening open date', async () => {
    const { days, symbol } = await read([row(2, '2026-03-23'), row(1, '2026-03-20'), row(0)])
    expect(symbol).toBe('600667.SH')
    expect(days.map(d => [d.date, d.present, d.missing])).toEqual([
      ['2026-03-20', 1, 47],
      ['2026-03-23', 1, 47],
      ['2026-03-24', 0, 48],
      ['2026-03-25', 0, 48],
      ['2026-03-26', 0, 48],
      [day, 1, 47],
    ])
    expect(days[2]).toMatchObject({ range: null, daily: null, amount: null })
    const swapped = raw([row()])
      .trim()
      .split('\r\n')
      .map(l =>
        l
          .split(',')
          .reverse()
          .map(s => '"' + s + '"')
          .join(','),
      )
      .join('\n')
    expect((await parseFive(bytes('\ufeff' + swapped), at)).days[0].slots[0]?.high).toBe(265700)
    const holiday = (await read([row(0, '2026-02-13'), row(0, '2026-02-24')])).days
    expect(holiday).toHaveLength(2)
  })
  it('never fills missing amounts and preserves large integer volume and exact value', async () => {
    const base = row().replace(
      '26.1500,26.5700,25.9800,26.2500,300,7875.0000',
      '1,1,1,1,9007199254740993,9007199254740993',
    )
    expect((await read([base])).days[0]).toMatchObject({
      shares: 9007199254740993n,
      amount: 90071992547409930000n,
    })
    expect((await read([row(), row(1).replace('7875.0000', '')])).days[0].amount).toBeNull()
  })
  it('only matches a complete historical day from the original request and never fills a quote', async () => {
    const quote = online()
    const before = structuredClone(quote)
    const file = await read([...series].reverse())
    const chosen = file.days[0]
    expect(chosen).toMatchObject({
      present: 48,
      missing: 0,
      empty: 0,
      shares: 14400n,
      amount: 3780000000n,
      daily: { open: 261500, last: 262500, high: 265700, low: 259800 },
    })
    expect(compareFive(file, chosen, quote).different).toEqual([])
    const alternate = await read(series.map((s, i) => (i === 47 ? s.replace('26.2500', '26.2501') : s)))
    expect(compareFive(alternate, alternate.days[0], quote).different).toEqual(['收'])
    expect(() => compareFive(alternate, chosen, quote)).toThrow()
    const partial = await read(series.slice(1))
    expect(compareFive(partial, partial.days[0], quote).online).toBeUndefined()
    for (const other of [
      undefined,
      online(at + 1000),
      online(when(day + 'T18:00:00')),
      { ...quote, symbol: '000001.SZ' },
      { ...quote, bars: [...quote.bars].reverse() },
    ]) {
      expect(compareFive(file, chosen, other).online).toBeUndefined()
    }
    const current = await read(series, when(day + 'T15:00:00'))
    expect(compareFive(current, current.days[0], online(when(day + 'T14:59:59'))).online).toBeUndefined()
    expect(quote).toEqual(before)
  })
  it.each([
    ['09:30', '093500000', '093000000'],
    ['13:00', '093500000', '130000000'],
    ['午间', '093500000', '113500000'],
    ['早盘前', '093500000', '092500000'],
    ['收市后', '093500000', '150500000'],
    ['秒', '093500000', '093501000'],
    ['毫秒', '093500000', '093500001'],
    ['无毫秒', '093500000', '093500'],
    ['日期串错', '20260327', '20260326'],
    ['日期无效', '2026-03-27', '2026-02-30'],
    ['未知年', '2026-03-27', '2024-03-27'],
    ['周末', '2026-03-27', '2026-03-28'],
    ['指数', 'sh.600667', 'sh.000001'],
    ['前缀', 'sh.600667', 'sz.600667'],
    ['价格精度', '26.1500', '26.15001'],
    ['科学计数', '26.1500', '2.615e1'],
    ['负股数', ',300,', ',-1,'],
    ['零成交', ',300,', ',0,'],
    ['小数股', ',300,', ',300.5,'],
    ['价格倒挂', '26.5700', '26.11'],
    ['成交额范围', '7875.0000', '7793.9999'],
    ['金额格式', '7875.0000', '=SUM(1)'],
    ['复权', '0000,3', '0000,2'],
    ['内嵌引号', 'sh.600667', 'sh."600667"'],
    ['负价', '25.9800', '-25.98'],
  ])('不接受 %s', async (_, needle, replacement) => {
    const record = row().replace(needle, replacement)
    expect(record).not.toBe(row())
    await expect(read([record])).rejects.toThrow(BarFileError)
  })
  it('rejects the entire file on size, invalid encoding, duplicate or bad identity', async () => {
    for (const input of [
      new Uint8Array([255]),
      new Uint8Array(fiveLimit + 1),
      new Uint8Array(0),
      bytes(fiveHeader),
      bytes(raw([row(), row()])),
      bytes(raw([row(), row(1).replace('sh.600667', 'sz.000001')])),
      bytes(raw([row()], fiveHeader.replace('close', 'open'))),
      bytes(raw([row() + ',secret'], fiveHeader + ',other')),
      bytes(raw([row(), row(0, '2027-01-04')])),
      bytes(raw([row(0, '2025-01-02'), row()])),
      bytes(raw(Array(12001).fill(row()))),
      bytes(raw([row() + ',text'])),
    ])
      await expect(parseFive(input, at)).rejects.toThrow(BarFileError)
  })
  it('keeps all 12,000 periods and supports cancellation before committing a new file', async () => {
    const market = readFileSync('tests/performance/fixtures/cohort-sessions.txt', 'utf8')
      .trim()
      .split('\n')
      .slice(0, 250)
    const big = bytes(raw(market.flatMap(date => ends.map((_, i) => row(i, date)))))
    let checkpoints = 0
    const result = await parseFive(big, at, async () => {
      checkpoints++
    })
    expect(result.rows).toBe(12000)
    expect(result.days.filter(d => d.daily)).toHaveLength(250)
    expect(checkpoints).toBe(46)
    await expect(
      parseFive(big, at, async () => {
        throw new Error('stopped')
      }),
    ).rejects.toThrow('stopped')
  })
})
