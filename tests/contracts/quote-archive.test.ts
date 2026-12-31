import { describe, expect, it } from 'vitest'
import type { LocalEdition, AsOfReport, AdjustedHistory, OnlineQuote } from '@stock/contracts'
import { readQuote } from '../../apps/desktop/main/quotes'
import { archiveQuery, beforeQuery, reconcileArchive } from '../../apps/desktop/renderer/quotes/archive'
import {
  evaluateFactors,
  factorHeader,
  factorLimit,
  FactorError,
} from '../../apps/desktop/renderer/quotes/factors'

const now = Date.parse('2026-04-16T09:45:36.080+08:00')
const symbol = '600000.SH'
function sample(): OnlineQuote {
  const bar = (d: number, last: number) => ({ date: '2026-04-' + d, last, open: 11, high: 14, low: 8 })
  const result = readQuote(
    {
      ok: true,
      endpoint: 'quote',
      data: [bar(16, 10.9), bar(15, 10.15), bar(14, 10.06), bar(13, 10.5), bar(10, 11.6)],
    },
    symbol,
    now,
  )
  if (!result.ok) throw Error('invalid sample')
  return result.quote
}
const quote = sample()
const saved = '2026-04-15T15:00:00+08:00'
const version: LocalEdition = {
  id: 11,
  committed: saved,
  summary: {
    source: 'baostock',
    format: 'baostock-csv',
    adjustment: 'declared-raw',
    fileSha: 'b'.repeat(64),
    received: saved,
    checked: saved,
    first: '2026-04-10',
    last: '2026-04-15',
    rows: 2,
    symbols: 1,
    added: 2,
    changed: 0,
    unchanged: 0,
    duplicates: 0,
    suspended: 0,
    warnings: [],
  },
}
const line: AsOfReport['days'][number] = {
  day: '2026-04-13',
  version: 11,
  closeFen: 1050,
  referenceFen: null,
  reference: 'missing',
  status: 'file-trading',
  basis: 'declared-raw',
  received: saved,
  checked: saved,
  committed: saved,
}
const report: AsOfReport = {
  source: 'baostock',
  symbol,
  start: '2026-04-10',
  end: '2026-04-15',
  asOf: saved,
  version: 11,
  digest: 'c'.repeat(64),
  days: [
    line,
    { ...line, day: '2026-04-15', closeFen: 1020, referenceFen: 1003, reference: 'unpaired' },
  ],
  gaps: ['2026-04-10', '2026-04-14'],
  scope: 'local-review',
}
describe('行情窗口内只读已有版本', () => {
  it('版本在查询前已保存，收盘日有明确边界，不读取请求日的盘中报价', () => {
    expect(archiveQuery(version, quote)).toEqual({
      version: 11,
      symbol,
      start: report.start,
      end: report.end,
    })
    expect(archiveQuery({ ...version, committed: '2026-04-15T14:59:59.999999+08:00' }, quote)?.end).toBe(
      '2026-04-14',
    )
    expect(archiveQuery({ ...version, committed: '2026-04-10T14:59:59+08:00' }, quote)).toBeNull()
    expect(beforeQuery({ ...version, committed: '2026-04-16T09:45:36.080000+08:00' }, quote)).toBe(true)
    for (const committed of [
      '2026-04-16T09:45:36.080001+08:00',
      '2026-04-15T22:00:00Z',
      '2026-02-30T12:00:00+08:00',
      '',
    ]) {
      expect(archiveQuery({ ...version, committed }, quote)).toBeNull()
    }
  })
  it('分开核对同日收盘、文件前收与交易标记，不反写或填补报价', () => {
    const before = structuredClone(quote)
    const result = reconcileArchive(quote, version, report)
    expect(result).toMatchObject({ same: 1, different: 1, single: 2, absent: 0, skipped: 1 })
    expect(result?.rows.map(r => r.kind)).toEqual(['different', 'online', 'same', 'online'])
    expect(result?.rows[0].point?.referenceFen).toBe(1003)
    expect(result?.rows[1].point).toBeUndefined()
    expect(result?.rows[2].point?.referenceFen).toBeNull()
    expect(quote).toEqual(before)
    expect(quote.evidence).toMatchObject({ status: 'unknown', referenceClose: null })
  })
  it('同一范围内还保留仅本机与双方都缺的交易日', () => {
    const missing = {
      ...quote,
      bars: quote.bars.filter(r => !['2026-04-13', '2026-04-14'].includes(r.date)),
    }
    const result = reconcileArchive(missing, version, report)
    expect(result?.rows.map(r => r.kind)).toEqual(['different', 'neither', 'file', 'online'])
    expect(result).toMatchObject({ same: 0, different: 1, single: 2, absent: 1 })
  })
  it('对不上所选来源、版本、范围、回执或行资格时不出结果', () => {
    const invalid: Partial<AsOfReport>[] = [
      { version: 12 },
      { source: 'csv' },
      { symbol: '600001.SH' },
      { asOf: '2026-04-15T15:00:00.000001+08:00' },
      { start: report.end },
      { end: report.start },
      { digest: 'a' },
      { gaps: [] },
      { gaps: [...report.gaps, line.day] },
      { days: [...report.days, line] },
    ]
    for (const change of invalid)
      expect(reconcileArchive(quote, version, { ...report, ...change })).toBeNull()
    const points: Partial<typeof line>[] = [
      { committed: '2026-04-15T15:00:00.000001+08:00' },
      { status: 'unknown' },
      { version: 12 },
      { referenceFen: 0 },
      { closeFen: 10.005 },
      { basis: 'daily-schema' },
      { received: 'bad' },
    ]
    for (const fault of points)
      expect(
        reconcileArchive(quote, version, { ...report, days: [{ ...line, ...fault }, report.days[1]] }),
      ).toBeNull()
  })
  it('限制单次核对的自然日跨度', () => {
    const older = {
      ...quote,
      bars: [
        ...quote.bars,
        { ...quote.bars[0], date: '2025-04-15' },
        { ...quote.bars[0], date: '2025-04-14' },
      ],
    }
    expect(archiveQuery(version, older)?.start).toBe('2025-04-15')
  })
})
const encode = (s: string) => new TextEncoder().encode(s)
const csv = (...rows: string[]) => encode([factorHeader, ...rows].join('\n'))
const source = 'sh.600000,2026-04-13,0.954321'
const input = csv('sh.600000,2026-04-15,1', source)
const history: AdjustedHistory = {
  source: 'ashareapi/kline',
  basis: 'forward-per-guide',
  scope: 'personal-display',
  symbol,
  requestedAt: now,
  receivedAt: now,
  checkedAt: now,
  identity: 'market-and-code',
  stale: false,
  cacheSeconds: null,
  degraded: false,
  bars: quote.bars,
}
describe('前复权文件按生效日向后适用', () => {
  it('只向前找已生效的最后一行，不拿首条补之前的交易日', () => {
    const r = evaluateFactors(quote, input)
    expect(r.rows.map(row => row.factor?.line)).toEqual([2, 3, 3, undefined])
    expect(r.rows.map(row => row.value)).toEqual(['10.15', '9.60046926', '10.0203705', null])
    expect(r).toMatchObject({
      total: 2,
      applied: 3,
      paired: 0,
      different: 0,
      uncovered: 0,
      lastUnit: true,
    })
    expect(r.rows.every(row => row.matches === null)).toBe(true)
  })
  it('先按八位原值相乘，再按六位对照，包含正好半个百万分之一元', () => {
    const bars = quote.bars.map(b => (b.date === '2026-04-13' ? { ...b, last: 10.020371 } : b))
    const r = evaluateFactors(quote, input, { ...history, bars })
    expect(r.rows.map(x => x.matches)).toEqual([true, false, true, null])
    expect(r).toMatchObject({ applied: 3, paired: 3, different: 1 })
    expect(() => evaluateFactors(quote, input, { ...history, symbol: '000001.SZ' })).toThrow(FactorError)
    expect(() => evaluateFactors(quote, input, { ...history, requestedAt: now - 1 })).toThrow(
      FactorError,
    )
  })
  it('允许带 BOM、换序、引号和完整五列。前复权因子未归一时原样保留', () => {
    const bytes = encode(
      '\uFEFF"foreAdjustFactor",code,adjustFactor,backAdjustFactor,dividOperateDate\r\n"0.812345",SH.600000,2,3,2024-12-30\r\n',
    )
    const r = evaluateFactors(quote, bytes)
    expect(r).toMatchObject({ lastUnit: false, applied: 4, uncovered: 1 })
    expect(r.rows[0].factor?.multiplier).toBe(812345n)
  })
  it('不接受缺失、重复或不规范的因子与可能泄露的字段', () => {
    const bad = [
      new Uint8Array(),
      new Uint8Array([255]),
      new Uint8Array(factorLimit + 1),
      csv(source, source),
      csv(...Array(513).fill(source)),
      csv(source + ',private'),
      encode(factorHeader + ',account\n' + source + ',private'),
      encode(factorHeader.replace('code', 'dividOperateDate') + '\n' + source),
      encode(factorHeader + ',backAdjustFactor,adjustFactor\n' + source + ',2,bad'),
      csv(source.replace('sh.600000', '600000')),
      csv(source.replace('sh.', 'sz.')),
      csv(source.replace('600000', '600001')),
      csv(source.replace('sh.', '"sh.')),
      ...['2026-04-16', '2026-04-18', '2026-04-06', '2026-02-30', '2028-01-04', '2026-1-01'].map(day =>
        csv(source.replace('2026-04-13', day)),
      ),
      ...['0', '-1', '1.0E1', '', '0001.00', '1.0000001', '=private', 'private'.repeat(50)].map(v =>
        csv(source.replace('0.954321', v)),
      ),
    ]
    for (const bytes of bad) {
      expect(() => evaluateFactors(quote, bytes)).toThrow(FactorError)
      expect(() => evaluateFactors(quote, bytes)).not.toThrow(/private|account|600001/)
    }
  })
})
