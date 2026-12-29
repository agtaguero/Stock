import { expect, it } from 'vitest'
import { afterDay, changes, move, yuan } from './values'
it('keeps the last fen for amounts near the largest exact wire integer', () => {
  expect(yuan(9_007_199_254_740_991)).toBe('90,071,992,547,409.91')
  expect(yuan(9_007_199_254_740_990)).toBe('90,071,992,547,409.90')
  expect(yuan(2)).toBe('0.02')
  expect(yuan(null)).toBe('—')
  expect(yuan(-102)).toBe('−1.02')
  expect(move(1001, 1000)).toBe('+0.10%')
  expect(move(999, 1000)).toBe('−0.10%')
  expect(move(1000, null)).toBe('前收缺失')
  expect(move(1000, 1000)).toBe('0.00%')
})
it('shows corrections beyond the closing price', () => {
  const previous = {
    name: null,
    openFen: 1050,
    highFen: 1060,
    lowFen: 950,
    closeFen: 1050,
    volumeShares: 100,
    amountFen: null,
    preCloseFen: 1000,
  }
  expect(
    changes({
      ...previous,
      symbol: '000001.SZ',
      date: '2025-12-29',
      revision: 2,
      previous,
      preCloseFen: 999,
      volumeShares: 101,
    }),
  ).toEqual(['前收 10.00 → 9.99', '成交股数 100 → 101'])
})

it('uses an inclusive calendar cutoff even at a year boundary and on leap day', () => {
  expect(afterDay('2024-02-28')).toBe('2024-02-29')
  expect(afterDay('2024-02-29')).toBe('2024-03-01')
  expect(afterDay('2026-12-31')).toBe('2027-01-01')
})
