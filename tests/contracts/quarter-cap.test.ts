import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { capitals, modes, waits } from '../../apps/desktop/renderer/pilot/cohortLedger'
import {
  decide,
  experiment,
  recipients,
  policies,
  signals,
  patterns,
  over,
  type CapRun,
} from '../../apps/desktop/renderer/pilot/quarterCap'
import { peakLabel, positionLabel } from '../../apps/desktop/renderer/pilot/quarterElements'
import raw from '../../docs/evidence/p2/cap-trial.json'

const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
function verify(run: CapRun) {
  const { summary, daysOver, excess, blocked, trimmed, unfilled, rows, statement, checks } = run
  const daily = statement.rows.map(r => [
    r.date,
    r.equity,
    r.holding,
    r.fees,
    r.plans,
    r.filled,
    r.outcome,
    r.cash,
    r.shares,
  ])
  const decisions = checks.map(c => [
    c.id,
    c.cash,
    c.held,
    c.limit,
    c.mark,
    c.requested,
    c.allowed,
    c.proposedCash,
    c.proposedHolding,
    c.finalCash,
    c.finalHolding,
  ])
  expect(daily.length).toBe(61)
  expect(run.summary.plans).toBe(rows.length)
  if (run.policy !== 'keep') {
    expect(checks.every(c => !c.allowed || !over(c.finalCash, c.finalHolding))).toBe(true)
    expect(excess).toBe(blocked + trimmed)
  }
  expect(
    rows.every(r =>
      r.ordered !== null
        ? r.ordered === r.filled! + r.cancelled!
        : r.fees === null && r.cancelled === null && r.steps.length === 0,
    ),
  ).toBe(true)
  return {
    summary,
    daysOver,
    excess,
    blocked,
    trimmed,
    unfilled,
    daily: digest(daily),
    orders: digest(rows),
    checks: digest(decisions),
  }
}
describe('Q-CAP / 1 独立买前检查', () => {
  it('每种处理逐笔核对收盘、费用、首个超限日期与拦截前后的数量', () => {
    expect(raw.trials).toHaveLength(156)
    expect(raw.policies).toEqual(policies)
    const totals = patterns.map(schedule => {
      const plans = signals(schedule)
      const counts = Object.fromEntries(
        policies.map(p => [
          p,
          {
            paths: 0,
            unsafe: 0,
            daysOver: 0,
            plans: 0,
            filled: 0,
            excess: 0,
            blocked: 0,
            trimmed: 0,
            unfilled: 0,
          },
        ]),
      )
      for (const cap of capitals)
        for (const mode of modes)
          for (const wait of waits) {
            if (wait === 0 && mode !== 'both') continue
            const sample = raw.trials.find(
              r => r.schedule === schedule && r.capital === cap && r.mode === mode && r.wait === wait,
            )!
            const group = experiment(plans, cap, mode, wait)
            expect(digest(group.map(verify)), JSON.stringify(sample)).toBe(sample.rows)
            for (const r of group) {
              const c = counts[r.policy]
              c.paths++
              c.unsafe += Number(r.daysOver > 0)
              c.plans += plans.length
              c.filled += r.summary.covered!
              for (const k of ['daysOver', 'excess', 'blocked', 'trimmed', 'unfilled'] as const)
                c[k] += r[k]
            }
          }
      return { schedule, counts }
    })
    expect(totals).toEqual(raw.totals)
  }, 20000)
  it('35% 含等号，差一分钱时收紧一手，已超限不强卖', () => {
    const at = 9660515
    expect(decide(100000, at, 1400, 2100, 2500, 'block').allowed).toBe(700)
    expect(decide(100000, at - 1, 1400, 2100, 2500, 'block').allowed).toBe(0)
    expect(decide(100000, at - 1, 1400, 2100, 2500, 'trim').allowed).toBe(600)
    expect(decide(100000, at - 1, 4400, 2100, 2500, 'trim').allowed).toBe(0)
    expect(() => decide(100000, at, 1400, 2100, 1800, 'upper')).toThrow()
    expect(() => decide(100000, at, 1400, 0, 2500, 'block')).toThrow()
    expect(() => decide(100000, at, 1400, 2100, 2500, 'sell' as never)).toThrow()
  })
  it('无计划日也可以超限，显示不掩盖微小差额', () => {
    const plan = signals('buys')
    expect(plan.some(p => p.day === '2026-12-10')).toBe(false)
    const r = experiment(plan, 200000, 'both', 30)[1]
    expect(r.daysOver).toBe(1)
    expect(r.summary).toMatchObject({ breach: '2026-12-10', exposure: 3500 })
    expect(peakLabel(r.summary)).toBe('>35.00%')
    expect(positionLabel(7055000, 20154844)).toBe('35.00399%，超过上限 8.0460 元')
    expect(positionLabel(350, 1000)).toBe('35.00000%')
    expect(positionLabel(350000000, 999999999)).toBe('>35.00000%，超过上限 0.0035 元')
    expect(positionLabel(350000000, 1000000001)).toBe('<35.00000%')
  })
  it('截断未来、移除当日成交、改变当日收盘，买前检查不变', () => {
    const plans = signals('B')
    const end = plans.findIndex(x => x.id === 'P009')
    const group = experiment(plans, 200000, 'both', 30)
    const short = [...plans.slice(0, end), { ...plans[end], close: 2500, tape: [] }]
    const changed = recipients(short, 200000, 'both', 30)
    expect(() => experiment(short, 200000, 'both', 30)).toThrow('收盘估值与成交账不符')
    expect(group.map(r => r.checks.find(x => x.id === 'P009')?.allowed)).toEqual([1500, 0, 600, 200])
    for (const [i, r] of group.entries()) {
      expect(changed[i].checks.at(-1)).toEqual(r.checks.find(x => x.id === 'P009'))
      expect(changed[i].rows.at(-1)?.ordered).toEqual(r.rows[end].ordered)
    }
    expect(() => experiment([plans[1], plans[0]], 200000, 'both', 30)).toThrow()
  })
})
