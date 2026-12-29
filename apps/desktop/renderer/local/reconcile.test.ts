import { expect, it } from 'vitest'
import type { DailyPoint } from '@stock/contracts'
import { reconcile } from './reconcile'

const point: DailyPoint = {
  symbol: '600000.SH',
  date: '2025-09-26',
  revision: 2,
  name: '样本',
  openFen: 1200,
  highFen: 1400,
  lowFen: 1100,
  closeFen: 1300,
  preCloseFen: 1300,
  volumeShares: 120000,
  amountFen: 152345600,
  previous: null,
}
const earlier = { ...point, date: '2025-09-25' }
it('never replaces a missing day with a nearby quote, a different exchange or another name', () => {
  for (const item of [earlier, { ...point, symbol: '000001.SZ' }]) {
    const result = reconcile([point], { symbol: point.symbol, points: [item], more: false })
    expect(result.counts.missing).toBe(1)
    expect(result.rows[0]?.peer).toBeUndefined()
  }
  const result = reconcile([earlier, point], {
    symbol: point.symbol,
    points: [{ ...point, name: null, revision: 1 }],
    more: true,
  })
  expect(result.counts).toEqual({ equal: 1, missing: 0, partial: 0, outside: 1, different: 0 })
})
it('compares native integers, and treats two unknown values as incomplete', () => {
  const amountFen = Number.MAX_SAFE_INTEGER
  const left = { ...point, amountFen }
  const right = { ...point, amountFen: amountFen - 1, preCloseFen: null }
  const unknown = { ...earlier, preCloseFen: null, amountFen: null }
  const result = reconcile([unknown, left], {
    symbol: point.symbol,
    points: [unknown, right],
    more: false,
  })
  expect(result.counts.partial).toBe(1)
  expect(result.counts.different).toBe(1)
  expect(result.rows[1]?.fields.map(f => f.state)).toEqual([
    'equal',
    'equal',
    'equal',
    'equal',
    'partial',
    'equal',
    'different',
  ])
})
