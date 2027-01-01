import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { decodePair } from '../../apps/desktop/renderer/pilot/cohortInput'
import { capitals, modes } from '../../apps/desktop/renderer/pilot/cohortLedger'
import { bridge, compareAmounts } from '../../apps/desktop/renderer/pilot/delayAmounts'
import ref from '../../docs/evidence/p2/delay-amounts.json'

const sessions = new Set(
  readFileSync('tests/performance/fixtures/cohort-sessions.txt', 'utf8').trim().split('\n'),
)
const plans = readFileSync('docs/evidence/p2/cohort-plans.csv')
const prints = readFileSync('docs/evidence/p2/cohort-prints.csv')
const input = decodePair(plans, prints, sessions)
const digest = (v: string | Uint8Array) => createHash('sha256').update(v).digest('hex')

it('uses the two predeclared input tables and the full comparison set', () => {
  expect([plans, prints].map(digest)).toEqual(ref.hashes)
  expect(ref.runs).toHaveLength(120)
  const main = ref.runs.filter(r => r.capital !== 1_000_000 && r.early > 0)
  expect(main).toHaveLength(54)
  expect(main.filter(r => r.summary.edge > 0)).toHaveLength(12)
  expect(main.filter(r => r.summary.edge < 0)).toHaveLength(42)
})

for (const capital of capitals)
  for (const mode of modes) {
    it(
      'checks all ten pairs against the independently verified results · ' + capital + ' ' + mode,
      () => {
        const runs = compareAmounts(input, capital, mode)
        expect(runs).toHaveLength(10)
        for (const { early, late, left, right, data } of runs) {
          const oracle = ref.runs.filter(
            r => r.capital === capital && r.mode === mode && r.early === early && r.late === late,
          )
          expect(oracle).toHaveLength(1)
          expect(digest(JSON.stringify(data.rows))).toBe(oracle[0].sha256)
          expect(data.summary).toEqual(oracle[0].summary)
          const reverse = bridge(input, right, left)
          expect(reverse.summary.best).toBe(data.summary.worst)
          expect(reverse.summary.worst).toBe(data.summary.best)
          expect(reverse.summary.edge! + data.summary.edge!).toBe(0)
          let total = 0
          for (const [i, r] of data.rows.entries()) {
            total += r.change!
            expect(r.edge).toEqual(total)
            expect(r.change).toEqual(r.carry! + r.price! + r.extra! + r.fees!)
            expect(r.change! + reverse.rows[i].change!).toBe(0)
          }
        }
      },
    )
  }

it('does not bridge a missing intermediate mark with an earlier close', () => {
  const gap = input.map((p, i) => (i ? p : { ...p, close: null }))
  const data = compareAmounts(gap, 200000, 'both')[0].data
  expect(data.summary).toEqual({
    parts: { carry: null, price: -23500, extra: null, fees: 15358 },
    missing: 2,
    best: null,
    worst: null,
    cash: -2965442,
    shares: 1300,
    stock: 2705300,
    edge: -260142,
  })
  expect(data.rows[0]).toMatchObject({
    common: 400,
    price: -3800,
    extra: null,
    change: null,
    edge: null,
  })
  expect(data.rows[1]).toMatchObject({ carry: null, change: null, edge: -15631 })
  expect(data.rows[2].change).toBe(-24322)
  const flat = compareAmounts([{ ...input[0], close: null, tape: [] }], 100000, 'phone')[0].data
  expect(flat.summary).toMatchObject({ missing: 0, edge: 0, stock: 0, best: null, worst: null })
  const all = compareAmounts(
    input.map(p => ({ ...p, close: null })),
    200000,
    'both',
  )[0].data
  expect(all.summary).toMatchObject({ edge: null, stock: null, shares: 1300 })
})

it('splits common shares in tape order and never counts a fee as a fill', () => {
  for (const first of [100, 200, 300, 400])
    for (const last of [100, 200, 300, 600]) {
      const p = input[0]
      const tape = [
        { ...p.tape[0], volume: first * 10 },
        { ...p.tape[5], volume: last * 10 },
      ]
      const data = compareAmounts([{ ...p, tape }], 200000, 'both')[0].data
      expect(data.rows[0].common).toBe(last)
      expect(data.rows[0].price).toBe(Math.min(first, last) * (2040 - 2047))
    }
})
it('rejects inconsistent components, identity or unsafe settlement values', () => {
  const { left, right } = compareAmounts(input, 200000, 'both')[0]
  for (const kind of ['fee', 'price', 'id', 'quantity', 'cash', 'value', 'absent', 'final', 'total']) {
    const b = structuredClone(right)
    const first = b.rows[0]
    if (kind === 'fee') first.steps[5][3] += 1
    if (kind === 'price') first.steps[5][2] = 2046
    if (kind === 'id') first.id = 'other'
    if (kind === 'quantity') first.steps[5][1] = 301
    if (kind === 'cash') first.cash = Number.MAX_SAFE_INTEGER
    if (kind === 'value') first.value = null
    if (kind === 'absent') b.rows.pop()
    if (kind === 'final') b.final = null
    if (kind === 'total') b.fees++
    expect(() => bridge(input, left, b)).toThrow()
  }
})
