import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { OnlineQuote } from '@stock/contracts'
import { readQuote } from '../../apps/desktop/main/quotes'
import {
  checkDailyProof,
  DailyProofError,
  dailyProofHeader,
  dailyProofLimit,
  price4,
} from '../../apps/desktop/renderer/quotes/dailyProof'
const csv = readFileSync('tests/e2e/status-example.csv', 'utf8')
const bytes = (s: string) => new TextEncoder().encode(s)
const symbols = '600667.SH'
const hour = Date.parse('2026-03-28T00:00:00+08:00')
const bar = (i: number, open: number, high: number, low: number, last: number) => ({
  date: '2026-03-' + i,
  open,
  high,
  low,
  last,
  volume: '12',
})
function sample(): OnlineQuote {
  const result = readQuote(
    {
      ok: true,
      endpoint: 'quote',
      data: [
        bar(27, 26.15, 26.57, 25.98, 26.25),
        bar(25, 24.3, 25.3, 24.13, 24.98),
        bar(24, 24.41, 24.73, 23.78, 23.95),
        bar(23, 23.54, 24.29, 23.37, 23.97),
      ],
    },
    symbols,
    hour,
  )
  if (!result.ok) throw Error(result.issue)
  return result.quote
}
const q = sample()
const verify = (input: string, quote = q) => checkDailyProof(quote, bytes(input))
describe('BaoStock 文件仅核对请求日以前的历史', () => {
  it('交易、停牌、缺行、四位小数和不同前收互不替代', () => {
    expect(csv.split('\n')[0]).toBe(dailyProofHeader)
    const snapshot = structuredClone(q)
    const report = verify(csv)
    expect(report).toMatchObject({
      files: 5,
      skipped: 0,
      excluded: 0,
      halted: 1,
      conflicts: 1,
      same: 2,
      different: 1,
      changed: 1,
      eligible: 2,
    })
    expect(report.rows).toHaveLength(5)
    const [one, two, three, four, five] = report.rows
    expect(one).toMatchObject({
      priorDay: '2026-03-26',
      priorClose: 263500,
      delta: -2000,
      rate: '+0.38%',
      file: { pre: 261500, line: 6 },
      reason: '前收有差',
      result: '四价一致',
    })
    expect(two).toMatchObject({ result: '仅文件', delta: 0 })
    expect(three).toMatchObject({
      differing: ['收'],
      file: { last: 249801 },
      reason: '上日停牌',
      delta: null,
    })
    expect(four).toMatchObject({ conflict: true, result: '停牌与量价冲突', rate: '—', delta: null })
    expect(five).toMatchObject({ reason: '缺前收', delta: null })
    expect(q).toEqual(snapshot)
  })
  it('在线只剩一天时也可与范围外相邻日核对，不推断文件当时可见', () => {
    const report = verify(csv, { ...q, bars: q.bars.slice(0, 1) })
    expect(report).toMatchObject({ files: 1, excluded: 4, changed: 1, eligible: 1, skipped: 0 })
    expect(report.rows[0].delta).toBe(-2000)
  })
  it('以上海发起日排除当日，当前文件也不接受跨午夜以后才可能出现的行', () => {
    const earlier = { ...q, evidence: { ...q.evidence, requestedAt: hour - 1 } }
    expect(() => verify(csv, earlier)).toThrow('原价请求日')
    const report = verify(csv.split('\n').slice(0, 4).join('\n'), earlier)
    expect(report).toMatchObject({ before: '2026-03-27', end: '2026-03-25', files: 3, skipped: 1 })
    expect(() =>
      verify(csv.split('\n').slice(0, 4).join('\n'), { ...earlier, bars: q.bars.slice(0, 1) }),
    ).toThrow('历史记录')
  })
  it('保留上一日缺行、双方都缺行，不跳过缺口倒找旧记录', () => {
    const short = csv.replace(/^2026-03-26,.+\n/m, '')
    const report = verify(short)
    expect(report.rows[0]).toMatchObject({ reason: '缺上日', delta: null, rate: '+0.38%' })
    expect(report.rows[1].result).toBe('双方缺行')
    expect(report.eligible).toBe(0)
    expect(verify(csv.replace(/^2026-03-24,.+\n/m, '')).rows[3].result).toBe('仅在线')
  })
  it('停牌日占位价不计入四价一致，空日线也不会变为成交', () => {
    const flat = {
      ...q.bars[2],
      open: 23.97,
      last: 23.97,
      low: 23.97,
      high: 23.97,
      lots: null,
      amount: null,
    }
    const report = verify(csv, { ...q, bars: [flat] })
    expect(report).toMatchObject({ halted: 1, conflicts: 0, same: 0, different: 0, eligible: 0 })
    expect(report.rows[0].result).toBe('停牌日在线有行')
    expect(verify(csv, { ...q, bars: q.bars.filter(b => b.date !== '2026-03-24') }).rows[3].result).toBe(
      '仅文件标停牌',
    )
    for (const trade of [{ lots: 1 }, { amount: 1 }, { high: 24 }]) {
      expect(verify(csv, { ...q, bars: [{ ...flat, ...trade }] }).conflicts).toBe(1)
    }
  })
  it('有标准附加字段、倒序、带引号及 BOM 时仍保留原行号', () => {
    const all = csv.trim().split('\n')
    const source =
      [
        '\ufeff' + all[0] + ',amount,turn,pctChg,peTTM,pbMRQ,psTTM,pcfNcfTTM,isST',
        ...all
          .slice(1)
          .reverse()
          .map(
            s =>
              s
                .split(',')
                .map(n => '"' + n + '"')
                .join(',') + ',,,-0.96,-4.63,,,,0',
          ),
      ].join('\r\n') + '\r\n'
    const report = verify(source)
    expect(report.rows[0]).toMatchObject({ file: { line: 2 }, delta: -2000 })
    expect(report.files).toBe(5)
  })
  it('四位与两位价格及百分点不经浮点相减或近零反号', () => {
    expect([0, 100, 1, -1, 10000, 123456].map(v => price4(v, true))).toEqual([
      '0.00',
      '+0.01',
      '+0.0001',
      '−0.0001',
      '+1.00',
      '+12.3456',
    ])
    expect(price4(null)).toBe('—')
    expect(verify(csv.replace('26.1500', '26.2501')).rows[0].rate).toBe('跌幅不足 0.01%')
    expect(verify(csv.replace('26.1500', '26.2499')).rows[0].rate).toBe('涨幅不足 0.01%')
    expect(verify(csv.replace('26.1500', '26.2500')).rows[0].rate).toBe('0.00%')
    expect(
      verify(csv.replace('26.1500', '20.00').replace('26.25,20.00', '26.251,20.00')).rows[0].rate,
    ).toBe('+31.26%')
  })
  it('成交额和股数用整数相乘，区间两端算入，超出万分之一元拒绝', () => {
    const price = (s: string) => dailyProofHeader + ',amount\n' + csv.trim().split('\n').at(-1) + ',' + s
    for (const v of ['77940', '79710.0000']) expect(verify(price(v)).files).toBe(1)
    for (const v of ['77939.9999', '79710.0001', '0'])
      expect(() => verify(price(v))).toThrow(DailyProofError)
  })
  it.each([
    ['date,code', 'code,code'],
    ['date,code', 'date,account'],
    ['date,code', 'date,code,user'],
    ['date,code', 'date,"code'],
    ['2026-03-23', '2026-02-30'],
    ['2026-03-23', '2026-03-24'],
    ['2026-03-23', '2026-01-01'],
    ['2026-03-23', '2024-11-01'],
    ['sh.600667', '600667'],
    ['sh.600667', 'sz.600667'],
    ['sh.600667', 'sh.600668'],
    ['sh.600667', '=bad'],
    ['24.9801', '24.98001'],
    ['24.9801', '2.4e1'],
    ['26.15,26.57', '30,26.57'],
    ['26.1500', '0'],
    ['1000,3,1', '1000,2,1'],
    ['1000,3,1', '0,3,1'],
    ['1000,3,1', '1.5,3,1'],
    ['1000,3,1', '1000,3,2'],
    ['23.97,0,3,0', '23.97,1,3,0'],
    ['23.97,0,3,0', '23.96,0,3,0'],
    ['23.97,23.97,0,3,0', '23.98,23.97,0,3,0'],
  ])('拒绝错误列、代码、休市、价格或状态 %s → %s', (from, to) => {
    expect(csv).toContain(from)
    expect(() => verify(csv.replace(from, to))).toThrow(DailyProofError)
  })
  it('没有重合日期、超行、超长、编码错误均无旧结果', () => {
    expect(() => verify(dailyProofHeader + '\n' + csv.split('\n')[1].replace('03-23', '03-20'))).toThrow(
      '没有重合',
    )
    for (const v of [
      new Uint8Array(),
      new Uint8Array(dailyProofLimit + 1),
      new Uint8Array([0xff]),
      bytes(dailyProofHeader + '\n' + 'a\n'.repeat(513)),
      bytes(csv + 'x'.repeat(513)),
    ]) {
      expect(() => checkDailyProof(q, v)).toThrow(DailyProofError)
    }
  })
  it('不接受代码、用途、时钟、价格精度或日期顺序有疑问的在线行情', () => {
    for (const bad of [
      { symbol: '000001.SH' },
      { evidence: { ...q.evidence, scope: 'trade' } },
      { evidence: { ...q.evidence, requestedAt: q.receivedAt + 1 } },
      { receivedAt: Number.NaN },
      { bars: [...q.bars].reverse() },
      { bars: [q.bars[0], q.bars[0]] },
      { bars: [{ ...q.bars[0], last: 26.25001 }] },
    ]) {
      expect(() => verify(csv, { ...q, ...bad } as OnlineQuote)).toThrow(DailyProofError)
    }
  })
})
