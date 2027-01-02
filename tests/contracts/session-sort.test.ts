import { expect, it } from 'vitest'
import { selectRows, type Row, type Order } from '../../apps/desktop/renderer/quotes/sessionRows'

function row(i: number, closeFen: number, priorFen: number | null): Row {
  const symbol = String(600000 + i) + '.SH'
  return {
    entry: {
      symbol,
      closeFen,
      priorFen,
      openFen: closeFen,
      lowFen: closeFen,
      highFen: closeFen,
      shares: 100,
      amountFen: null,
    },
    name: '',
    key: '',
    pinned: i % 3 === 1,
  }
}

function reference(rows: Row[], order: Order) {
  return [...rows].sort(({ entry: a }, { entry: b }) => {
    const code = a.symbol === b.symbol ? 0 : a.symbol < b.symbol ? -1 : 1
    if (a.priorFen === null || b.priorFen === null)
      return Number(a.priorFen === null) - Number(b.priorFen === null) || code
    // Compare signed changes over prior close, without rounding displayed percentages.
    const x = BigInt(a.closeFen - a.priorFen) * BigInt(b.priorFen)
    const y = BigInt(b.closeFen - b.priorFen) * BigInt(a.priorFen)
    return x === y ? code : (x < y ? -1 : 1) * (order === 'declines' ? 1 : -1)
  })
}

it('跨过安全整数边界，两个舍入后相同的乘积仍须区分精确涨幅', () => {
  const a = row(1, 99_999_998, 99_999_997)
  const b = row(2, 99_999_997, 99_999_996)
  const lhs = a.entry.closeFen * b.entry.priorFen!
  const rhs = b.entry.closeFen * a.entry.priorFen!
  expect(Number.isSafeInteger(lhs)).toBe(false)
  expect(lhs).toBe(rhs)
  expect(
    BigInt(a.entry.closeFen) * BigInt(b.entry.priorFen!) -
      BigInt(b.entry.closeFen) * BigInt(a.entry.priorFen!),
  ).toBe(-1n)
  for (const rows of [
    [a, b],
    [b, a],
  ]) {
    expect(selectRows(rows, 'all', '', 'gains')).toEqual([b, a])
    expect(selectRows(rows, 'all', '', 'declines')).toEqual([a, b])
  }
})

it('小分值、跨界相邻比率、方向相反、缺参考和真同值按精确涨跌分数核对', () => {
  const rows = [row(1, 1, 99_999_999), row(2, 99_999_999, 1), row(3, 99_999_999, null)]
  for (const base of [10_000, 94_906_220, 99_999_900]) {
    for (let i = 0; i < 96; i++) {
      const n = base + i
      for (const change of [-1, 0, 1]) rows.push(row(rows.length + 1, n + change, n))
    }
  }
  rows.push(row(rows.length + 1, 1, null))
  rows.reverse()
  const before = structuredClone(rows)
  for (const order of ['gains', 'declines'] as const) {
    const actual = selectRows(rows, 'all', '', order)
    const expected = reference(rows, order)
    expect(actual.map(r => r.entry.symbol)).toEqual(expected.map(r => r.entry.symbol))
    expect(selectRows(rows, 'pinned', 'ＳＨ６００', order)).toEqual(expected.filter(r => r.pinned))
  }
  expect(rows).toEqual(before)
})

it('未按代码筛选时，不同金额与不同比率无需读代码，输入顺序不变', () => {
  let reads = 0
  const rows = [4, 1, 2, 3].map(i => {
    const r = row(i, 1000 + i, 1000)
    r.entry.amountFen = 1000 * i
    const symbol = r.entry.symbol
    Object.defineProperty(r.entry, 'symbol', {
      get() {
        reads++
        return symbol
      },
    })
    return r
  })
  const order = (o: Order) => selectRows(rows, 'all', '', o).map(r => r.entry.closeFen)
  expect(order('amount')).toEqual([1004, 1003, 1002, 1001])
  expect(order('gains')).toEqual([1004, 1003, 1002, 1001])
  expect(order('declines')).toEqual([1001, 1002, 1003, 1004])
  expect(reads).toBe(0)
  expect(order('code')).toEqual([1001, 1002, 1003, 1004])
  expect(reads).toBeGreaterThan(0)
  expect(rows.map(r => r.entry.closeFen)).toEqual([1004, 1001, 1002, 1003])
})

it('零成交额排在未知之前，比例相同、金额相同和均缺值时按代码升序', () => {
  const rows = [row(4, 105, 100), row(3, 200, null), row(2, 210, 200), row(1, 100, null)]
  rows[0].entry.amountFen = rows[2].entry.amountFen = 0
  for (const order of ['amount', 'gains', 'declines'] as const) {
    const actual = selectRows(rows, 'all', '', order)
    expect(actual.map(r => r.entry.symbol)).toEqual(['600002.SH', '600004.SH', '600001.SH', '600003.SH'])
  }
})
