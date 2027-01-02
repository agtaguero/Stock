import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { CohortIssue } from '../../apps/desktop/renderer/pilot/cohortInput'
import { decodeActions, decisionCsv } from '../../apps/desktop/renderer/pilot/personalInput'
import {
  choiceFromFills,
  summarizeFills,
  type FillDraft,
  type FillSummary,
} from '../../apps/desktop/renderer/pilot/personalFills'

type Example = {
  decision: string
  ordered: string
  rows: FillDraft[]
  fee: string
  expected: FillSummary
}

it('按独立的十进制账复算 320 份本人合成委托，逐份拒收重复笔和超量笔', () => {
  const cases: Example[] = JSON.parse(
    execFileSync('python3', ['-I', 'tests/performance/p2_fills_oracle.py'], {
      encoding: 'utf8',
      timeout: 15000,
      maxBuffer: 2 * 1024 * 1024,
    }),
  )
  expect(cases).toHaveLength(320)
  const plan = { low: 10, high: 1_000_000 }
  let complete = 0
  for (const { decision, ordered, rows, fee, expected } of cases) {
    const total = (data: FillDraft[]) => summarizeFills(plan, decision, ordered, data, fee)
    const got = total(rows)
    expect(got).toEqual(expected)
    if (got.state === 'complete') complete++
    const last = rows[rows.length - 1]
    const tooMany = {
      ...last,
      shares: String(Number(last.shares) + Number(ordered) - expected.filled + 1),
    }
    expect(() => total([...rows.slice(0, -1), tooMany])).toThrow(CohortIssue)
    const repeat = { ...last, time: last.time.replaceAll(':', '') }
    expect(() => total([...rows, repeat])).toThrow(CohortIssue)
  }
  expect(complete).toBe(160)
})

it('把七条已有汇总拆成等金额的合成笔，逐行还原整张决定表', () => {
  const sessions = new Set(
    readFileSync('tests/performance/fixtures/cohort-sessions.txt', 'utf8').trim().split('\n'),
  )
  const files = ['plans', 'prints', 'views', 'actions'].map(name =>
    readFileSync('docs/evidence/p2/cohort-' + name + '.csv'),
  )
  const entries = decodeActions(files, sessions)
  const clock = (s: number) => new Date(Date.UTC(2027, 0, 4, 9, 30, s)).toISOString().slice(11, 19)
  let checked = 0
  const updated = entries.map(entry => {
    const c = entry.choice
    if (!c?.filled || !c.ordered || !c.amount) return entry
    // Fabricate a valid split preserving the exact gross, without implying
    // anything about the actual order of trades in the unitemized input.
    const unit = Math.floor(c.amount / c.filled)
    const upper = c.amount % c.filled
    const rows = [c.filled - upper, upper].flatMap((q, i) =>
      q
        ? [{ time: clock(c.decision + i), shares: String(q), price: ((unit + i) / 100).toFixed(2) }]
        : [],
    )
    const value = choiceFromFills(
      entry.viewed.plan,
      c.route,
      clock(c.decision),
      clock(c.logged),
      String(c.ordered),
      rows,
      c.fee === null ? '' : (c.fee / 100).toFixed(2),
    )
    expect(value.choice).toEqual(c)
    checked++
    return { ...entry, choice: value.choice }
  })
  expect(checked).toBe(7)
  expect(decisionCsv(updated)).toBe(files[3].toString())
})
