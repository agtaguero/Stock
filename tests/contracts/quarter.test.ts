import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { capitals, modes } from '../../apps/desktop/renderer/pilot/cohortLedger'
import {
  calendar,
  report,
  summarize,
  outlay,
  versus,
} from '../../apps/desktop/renderer/pilot/quarterLedger'
import { sample, demoCosts, close, period } from '../../apps/desktop/renderer/pilot/quarterSample'
import reference from '../../docs/evidence/p2/quarter.json'

const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
const days = calendar(period)

describe('Q-LAG / 1 independent calendar, signals, executions and daily accounts', () => {
  it('uses all 61 actual market days, including no-plan days', () => {
    expect(reference.sessions).toBe(61)
    expect(days).toHaveLength(61)
    expect(days[0]).toBe('2026-10-08')
    expect(days.at(-1)).toBe('2026-12-31')
    expect(digest(days.map((d, i) => [d, close(i)]))).toBe(reference.market)
    expect(reference.trials).toHaveLength(4)
    for (const period of ['2024Q3', '2026Q0', '2026q2', '2028Q1', '2026Q4 '])
      expect(() => calendar(period)).toThrow()
  })
  for (const cash of capitals)
    for (const mode of modes) {
      it(
        cash +
          ' / ' +
          mode +
          ' matches the Python ledgers, both message channels and comparison exclusions',
        () => {
          const review = sample(cash, mode)
          const trial = reference.trials.find(x => x.capital === cash)!
          expect(trial.runs).toHaveLength(17)
          expect(review.messages).toEqual(trial.receipts)
          const all = report(review, demoCosts, true)
          expect(all).toHaveLength(10)
          expect(all.find(r => r.book === 'ME')).toMatchObject({
            record: undefined,
            data: undefined,
            increment: null,
            gap: null,
          })
          for (const row of all.filter(x => x.book !== 'ME')) {
            const wait = row.book.startsWith('B') && row.book !== 'BASE' ? Number(row.book.slice(1)) : 0
            const source = trial.runs.filter(
              x =>
                x.book === (wait ? 'B' : row.book) &&
                x.mode === (wait ? mode : 'both') &&
                x.wait === wait,
            )
            expect(source).toHaveLength(1)
            const ref = source[0]
            expect(row.data).toEqual(ref.summary)
            expect({ increment: row.increment, gap: row.gap }).toEqual(ref.relative)
            const statuses: Record<string, number> = {}
            const daily = row.record!.rows.map(r => {
              if (r.outcome) statuses[r.outcome] = (statuses[r.outcome] ?? 0) + 1
              return [
                r.date,
                r.equity,
                r.holding,
                r.fees,
                r.plans,
                r.filled,
                r.outcome,
                r.cash,
                r.shares,
              ]
            })
            expect(statuses).toEqual(ref.statuses)
            expect(digest(daily)).toEqual(ref.daily)
            expect(digest(review.orders![row.book])).toEqual(ref.orders)
          }
        },
      )
    }
  it('does not award excess for a higher profit at a higher exposure', () => {
    const summary = report(sample(200000, 'both'), demoCosts, true)
    expect(summary.find(x => x.book === 'B30')).toMatchObject({
      data: { pnl: 165168, exposure: 5429, breach: '2026-10-20' },
      gap: null,
      increment: null,
    })
    expect(summary.find(x => x.book === 'B')).toMatchObject({
      data: { pnl: 21715, fees: 48885 },
      gap: -109474,
      increment: -146974,
    })
    expect(outlay({ ...demoCosts, existing: 999999 })).toBe(37500)
    expect(outlay({ ...demoCosts, notice: null })).toBeNull()
    expect(outlay({ ...demoCosts, notice: 0 })).toBe(36000)
    expect(outlay({ ...demoCosts, infra: 0.1 })).toBeNull()
  })
})

describe('a missing day, a blank, and zero have different meanings', () => {
  const rows = days.map(date => ({
    date,
    equity: 1000000,
    holding: 350000,
    fees: 0,
    plans: 1,
    filled: 1,
  }))
  const statement = { capital: 1000000, rows }
  const basic = summarize(period, statement)
  it('keeps the earliest tie and includes the opening peak', () => {
    const day = { ...rows[0], equity: 750000 }
    const item = summarize(period, {
      ...statement,
      rows: [day, ...rows.slice(1, -1), { ...day, date: days.at(-1)! }].reverse(),
    })
    expect(item).toMatchObject({ drawdown: 2500, high: 'OPEN', low: days[0], pnl: -250000 })
    expect(basic).toMatchObject({
      drawdown: 0,
      high: null,
      low: null,
      breach: null,
      fees: 0,
      covered: 61,
    })
  })
  it('compares unrounded ratios, never mismatched quarters or capitals', () => {
    const over = summarize(period, {
      ...statement,
      rows: [...rows.slice(0, -1), { ...rows.at(-1)!, holding: 350001 }],
    })
    expect(over.exposure).toBe(basic.exposure)
    expect(over.breach).toBe(days.at(-1))
    for (const item of [over, { ...basic, period: '2026Q3' }, { ...basic, capital: 999999 }]) {
      expect(versus(basic, item, 0, true).gap).toBeNull()
      expect(versus(item, basic, 0, true).gap).toBeNull()
    }
    expect(versus(basic, basic, 0, false).gap).toBeNull()
    expect(versus(basic, basic, 0, true)).toEqual({ gap: 0, increment: 0 })
    expect(versus(basic, basic, null, true)).toEqual({ gap: 0, increment: null })
  })
  it.each(['fees', 'holding', 'equity'])('marks missing %s rather than carrying forward', key => {
    const item = summarize(period, {
      ...statement,
      rows: [{ ...rows[0], [key]: null }, ...rows.slice(1)],
    })
    expect(item).toMatchObject({
      complete: 60,
      pnl: null,
      fees: null,
      drawdown: null,
      exposure: null,
      plans: 61,
    })
    expect(versus(item, basic, 1, true).increment).toBeNull()
  })
  it('blocks duplicates, negative fees, borrowing, incorrect dates and coverage', () => {
    for (const patch of [
      { date: days[1] },
      { date: '2026-10-04' },
      { fees: -1 },
      { holding: 1000001 },
      { filled: 2 },
      { plans: 10001 },
      { fees: NaN },
    ]) {
      expect(() =>
        summarize(period, { ...statement, rows: [{ ...rows[0], ...patch }, ...rows.slice(1)] }),
      ).toThrow()
    }
    const incomplete = summarize(period, { ...statement, rows: rows.slice(1) })
    expect(incomplete.plans).toBeNull()
    expect(incomplete.pnl).toBeNull()
  })
})
