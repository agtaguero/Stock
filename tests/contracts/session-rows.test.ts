import { expect, it } from 'vitest'
import type { OnlineQuote, SessionStock, SessionTable, StockDirectory } from '@stock/contracts'
import {
  previousTableDate,
  compareDay,
  tableRows,
  selectRows,
  rowCounts,
  safePercent,
} from '../../apps/desktop/renderer/quotes/sessionRows'

const day = '2026-12-31'
const close = Date.parse('2026-12-31T16:00:00Z')
const code = '600018.SH'
function row(
  symbol: string,
  closeFen: number,
  priorFen: number | null,
  amountFen: number | null = null,
): SessionStock {
  return {
    symbol,
    openFen: 2501,
    highFen: 2514,
    lowFen: 2500,
    closeFen,
    priorFen,
    shares: 12501,
    amountFen,
  }
}
const a = row(code, 2504, 2500, 10123)
const b = row('000117.SZ', 2500, null)
const c = row('600019.SH', 2500, 2501, 0)
const d = row('300001.SZ', 2500, 2500, 10123)
const data: SessionTable = {
  source: 'moneytree',
  date: day,
  requestedAt: close,
  receivedAt: close,
  checkedAt: close,
  total: 4,
  outside: 0,
  badPrice: 0,
  badActivity: 0,
  entries: [a, b, c, d],
}
const dir: StockDirectory = {
  source: 'tickflow-free/instruments',
  scope: 'personal-display',
  market: 'SH',
  requestedAt: close,
  receivedAt: close,
  checkedAt: close,
  excluded: 0,
  entries: [
    { symbol: code, name: 'Ｓ T 青池', listingDate: null },
    { symbol: '600020.SH', name: '青池', listingDate: null },
  ],
}
const rows = tableRows(data, { SH: dir }, [b.symbol, code, '600020.SH'])
const codes = (items: typeof rows) => items.map(x => x.entry.symbol)
it('上海时区今晚才跨月，春节与未知年份不猜测开市', () => {
  expect(previousTableDate(close)).toBe(day)
  expect(previousTableDate(close - 1)).toBe('2026-12-30')
  expect(previousTableDate(Date.parse('2027-01-04T12:00Z'))).toBe(day)
  expect(previousTableDate(Date.parse('2026-02-24T07:00Z'))).toBe('2026-02-13')
  for (const t of [
    NaN,
    Infinity,
    -1,
    close + 0.5,
    Date.UTC(2030, 1),
    Date.UTC(2025, 0, 1),
    Date.UTC(10000, 0),
  ])
    expect(previousTableDate(t)).toBe('')
})
it('查找用本机已有的名录和完整市场标记，缺席的收藏不会凭空增加行数', () => {
  expect(codes(selectRows(rows, 'all', ' ６０００１ ', 'code'))).toEqual([a.symbol, c.symbol])
  expect(codes(selectRows(rows, 'pinned', '０００1.Sz', 'code'))).toEqual([b.symbol])
  expect(codes(selectRows(rows, 'all', 's h 60001', 'code'))).toEqual([a.symbol, c.symbol])
  expect(codes(selectRows(rows, 'all', 'sＴ青', 'code'))).toEqual([code])
  expect(codes(selectRows(rows, 'SH', '池', 'code'))).toEqual([code])
  for (const q of ['000117.SH', 'sh600018.SH', 'sh000117', '青池2', '0000117'])
    expect(selectRows(rows, 'all', q, 'code')).toEqual([])
  expect(selectRows(rows, 'SZ', '池', 'code')).toEqual([])
  expect(selectRows(rows, 'pinned', '', 'code')).toHaveLength(2)
  expect(selectRows(tableRows(data, {}, []), 'all', '青', 'code')).toEqual([])
  expect(rows[0].name).toBe('Ｓ T 青池')
})
it('按涨跌与成交额交换方向时缺项始终排尾，平手按代码，不改动输入', () => {
  expect(rowCounts(rows)).toEqual({ up: 1, down: 1, flat: 1, unknown: 1 })
  expect(codes(selectRows(rows, 'all', '', 'amount'))).toEqual([d.symbol, code, c.symbol, b.symbol])
  expect(codes(selectRows(rows, 'all', '', 'declines'))).toEqual([c.symbol, d.symbol, code, b.symbol])
  expect(codes(selectRows(rows, 'all', '', 'gains'))).toEqual([code, d.symbol, c.symbol, b.symbol])
  expect(codes(rows)).toEqual(data.entries.map(v => v.symbol))
  expect(rows.map(r => safePercent(r.entry))).toEqual(['+0.16%', '待核', '−0.04%', '0.00%'])
})
it('百分比舍入中点、极小差值、跨过安全乘法边界时按精确比率排序', () => {
  expect(safePercent(row(code, 20001, 20000))).toBe('+0.01%')
  expect(safePercent(row(code, 19999, 20000))).toBe('−0.01%')
  expect(safePercent(row(code, 20002, 20001))).toBe('涨不足 0.01%')
  expect(safePercent(row(code, 20000, 20001))).toBe('跌不足 0.01%')
  const r = [row(a.symbol, 99999998, 99999997), row(c.symbol, 99999997, 99999996)]
  expect(codes(selectRows(tableRows({ ...data, entries: r }, {}, []), 'all', '', 'gains'))).toEqual([
    c.symbol,
    a.symbol,
  ])
})
it('全量排序与小整数的独立除法相符，对同一行不重复计数', () => {
  const entries = Array.from({ length: 20000 }, (_, i) =>
    row(
      String(600000 + i) + '.SH',
      2000 + (i % 779),
      i % 11 === 0 ? null : 2000 + (i % 113),
      i % 37 === 0 ? null : i % 301,
    ),
  )
  const t = tableRows({ ...data, entries, total: entries.length }, {}, [])
  const sorted = selectRows(t, 'all', '', 'gains')
  expect(new Set(codes(sorted)).size).toBe(20000)
  expect(rowCounts(sorted)).toEqual(rowCounts(t))
  let previous = Infinity
  for (const { entry: s } of sorted) {
    const current = s.priorFen === null ? -Infinity : s.closeFen / s.priorFen
    if (current > previous) throw Error('inconsistent order')
    previous = current
  }
  expect(codes(selectRows(t, 'all', '', 'declines')).slice(-1819)).toEqual(
    entries.filter(x => x.priorFen === null).map(x => x.symbol),
  )
})
it('原价只对唯一的同代码同交易日，逐项独立检查分、股及缺项', () => {
  const q: OnlineQuote = {
    symbol: code,
    receivedAt: close,
    evidence: {
      source: 'ashareapi/quote',
      scope: 'personal-display',
      requestedAt: close,
      checkedAt: close,
      eventAt: null,
      publishedAt: null,
      referenceClose: null,
      status: 'unknown',
      basis: 'unadjusted-per-guide',
      identity: 'request-only',
      previousSession: null,
      missingSessions: null,
    },
    stale: true,
    cacheSeconds: null,
    degraded: true,
    bars: [
      {
        date: day,
        open: 25.01,
        high: 25.141,
        low: 24.99,
        last: 25.04,
        lots: 125.01,
        amount: null,
        turnover: null,
      },
    ],
  }
  expect(compareDay(a, day, q)).toEqual(['相同', '精度不同', '不同', '相同', '相同', '缺项'])
  expect(compareDay(a, day, { ...q, bars: [{ ...q.bars[0], lots: 125.011, amount: 101.23 }] })).toEqual([
    '相同',
    '精度不同',
    '不同',
    '相同',
    '精度不同',
    '相同',
  ])
  expect(compareDay(a, day)).toBeNull()
  expect(compareDay(a, '2026-12-30', q)).toBeNull()
  expect(compareDay(a, day, { ...q, symbol: b.symbol })).toBeNull()
  expect(compareDay(a, day, { ...q, bars: q.bars.concat(q.bars) })).toBeNull()
})
