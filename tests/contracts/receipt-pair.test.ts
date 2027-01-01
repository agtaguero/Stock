import { describe, expect, it } from 'vitest'
import source from '../../docs/evidence/p2/receipt-pair.json'
import {
  alternatives,
  firstExample,
  secondExample,
  paired,
  slots,
} from '../../apps/desktop/renderer/pilot/backgroundPair'
import { channels } from '../../apps/desktop/renderer/pilot/backgroundLedger'
describe('两路受理和证明分别配对', () => {
  it('同一路凑齐才获证，手机确认在报价前一秒和同秒不同', () => {
    expect(paired(firstExample, 1, 'both').states[0]).toMatchObject({
      state: 'proof',
      proof: 45,
      delivered: null,
      known: null,
    })
    expect(paired(secondExample, 2, 'both').states.map(s => s.state)).toEqual(['proof', 'accepted'])
    expect(paired(secondExample, 2, 'both').rows.every(row => row.start === null)).toBe(true)
    expect(paired(firstExample, 2, 'both').rows[0]).toMatchObject({ start: 74, at: 75, price: 2045 })
    expect(paired(secondExample, 3, 'both').rows[0]).toMatchObject({ start: 75, at: 311, price: 2036 })
    expect(paired(secondExample, 3, 'email').rows[0]!.start).toBeNull()
    expect(paired(secondExample, 4, 'email').rows[0]!.start).toBe(100)
    expect(paired(secondExample, 1, 'both').states[0]!.known).toBeNull()
  })
  it('逐项比对 Python 在重启前后写入的记录和 1800 个基准或等待结果', () => {
    expect(source.version).toBe('B-PAIR/1')
    expect(source.slots).toEqual(slots)
    expect(source.orders.map(o => o.order)).toEqual(alternatives)
    expect(new Set(alternatives.map(order => order.join())).size).toBe(24)
    let unconfirmed = 0,
      earlier = 0,
      cells = 0
    source.orders.forEach(({ steps }, i) => {
      expect(steps).toHaveLength(slots.length)
      steps.forEach((expected, count) => {
        const { states, rows, now } = paired(i, count, 'both')
        expect(now).toBe(slots[count])
        if (count === 2 && rows[0]!.start === null) unconfirmed++
        if (count === 4 && rows[0]!.at === 75) earlier++
        const results = ([...channels, 'both'] as const).map(method => {
          const current = paired(i, count, method)
          return [current.original, ...current.rows].map(({ start, at, price, label }) => {
            cells++
            return [start, at, price, label]
          })
        })
        expect({
          channels: states.map(s => [s.state, s.accepted, s.proof, s.delivered, s.known]),
          results,
        }).toEqual(expected)
      })
    })
    expect([unconfirmed, earlier, cells]).toEqual([16, 4, 1800])
  })
  it('不接受空的顺序或无效步数', () => {
    for (const n of [NaN, Infinity, -1, 2.5, 24]) expect(() => paired(n, 0, 'both')).toThrow()
    for (const n of [NaN, Infinity, -1, 2.5, 5]) expect(() => paired(0, n, 'phone')).toThrow()
  })
})
