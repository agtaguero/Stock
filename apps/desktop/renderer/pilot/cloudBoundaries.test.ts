import { expect, test } from 'vitest'
import original from '../../../../docs/evidence/p2/cloud-boundaries.json'
import {
  type Choices,
  type Policy,
  type Timing,
  inspect,
  initial,
  policies,
  timings,
} from './cloudBoundaries'

test('三种计量顺序逐岗组合，逐一核算 500 次交接与三张口径相同的账单', () => {
  const times = Object.keys(timings) as Timing[]
  const rights = Object.keys(policies) as Policy[]
  const arrived = { early: -1, before: 0, after: 1, late: 3, missing: Infinity }
  let n = 0
  let manager = 0
  let independent = 0
  let both = 0
  for (const a of times)
    for (const b of times)
      for (const d of times)
        for (const p of rights) {
          const row = inspect([a, b, d], p)
          expect(row).not.toBeNull()
          if (!row) throw Error('缺少交接记录')
          n++
          manager += Number(row.manager)
          independent += Number(row.independent)
          both += Number(row.manager && row.independent)
          expect(row.manager).toBe(
            Math.max(arrived[a], arrived[b]) <= 0 && (p === 'valid' || p === 'expired'),
          )
          expect(row.independent).toBe(arrived[d] <= 0 && (p === 'valid' || p === 'revoked'))
          for (const [i, cutoff] of [0, 2, 3].entries()) {
            const awaiting = [a, b, d].map(t => arrived[t] > cutoff)
            const pending = awaiting.filter(Boolean).length
            const heldFen = 200 * Number(awaiting[1]) + 150 * Number(awaiting[2])
            const decFen = 260 - 120 * Number(awaiting[1]) - 90 * Number(awaiting[2])
            expect(row.snapshots[i]).toEqual({
              decFen,
              heldFen,
              freeFen: 500 - heldFen,
              pending,
              heldUnits: 2 * pending,
              weekUnits: 9 - 2 * pending,
            })
          }
        }
  expect([n, manager, independent, both]).toEqual([500, 40, 100, 8])
})

test('同秒接管留下相同最终费用，但不补 B 资格，零费用也占席', () => {
  const prior = inspect(['before', 'before', 'late'], 'valid')!
  const after = inspect(initial, 'valid')!
  expect(prior.manager).toBe(true)
  expect(after.manager).toBe(false)
  expect(prior.snapshots.slice(1)).toEqual(after.snapshots.slice(1))
  expect(after.issues).toEqual([null, '接管时缺计量', '接管时缺计量'])
  expect(after.released).toBe(350)
  const missing = inspect(['missing', 'early', 'early'], 'valid')!
  expect(missing.remainingHolds).toBe(1)
  expect(missing.snapshots[2]).toMatchObject({ decFen: 260, heldFen: 0, freeFen: 500 })
  expect(missing.independent).toBe(true)
  expect(missing.manager).toBe(false)
})

test('缺项或冲突的本地归档不会填补为正常情形', () => {
  const ready: Choices = ['early', 'early', 'early']
  const damaged = [
    (copy: typeof original) => {
      copy.cases.push(copy.cases[0])
    },
    (copy: typeof original) => {
      copy.cases.shift()
    },
    (copy: typeof original) => {
      copy.cases[0].balances[1] = 999
    },
    (copy: typeof original) => {
      copy.balances[0].heldFen = 1
    },
    (copy: typeof original) => {
      copy.balances[0].weekUnits = 0
    },
    (copy: typeof original) => {
      copy.cases[0].access.valid[2] = false
    },
    (copy: typeof original) => {
      copy.localFallback = true
    },
    (copy: typeof original) => {
      copy.cDenied = false
    },
    (copy: typeof original) => {
      copy.calls.new = 1
    },
    (copy: typeof original) => {
      copy.janFen = 260
    },
    (copy: typeof original) => {
      copy.orders = 1
    },
  ]
  for (const change of damaged) {
    const copy = structuredClone(original)
    change(copy)
    expect(inspect(ready, 'valid', copy)).toBeNull()
  }
  expect(inspect(['early', 'early', 'other' as Timing], 'valid')).toBeNull()
  expect(inspect(ready, 'toString' as Policy)).toBeNull()
  expect(inspect(ready, 'revoked')?.manager).toBe(false)
  expect(inspect(ready, 'expired')?.independent).toBe(false)
})
