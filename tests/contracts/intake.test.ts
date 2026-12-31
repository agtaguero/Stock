import { it, expect } from 'vitest'
import type { Intake } from '@stock/contracts'
import { checkedIntake, groups, forTopic } from '../../apps/desktop/renderer/workspaces/review/intake'

function read(): Intake {
  const row = {
    key: 'L01',
    company: '样例',
    source: '成交',
    original: '成交记录',
    happened: '10:33:00',
    received: '10:33:01',
    decision: null,
  }
  return {
    at: '10:33:01',
    date: '2026-12-29',
    source: 'fixture',
    audit: null,
    rounds: [],
    notes: [
      row,
      {
        ...row,
        key: 'L02',
        happened: '09:30:00',
        received: '09:30:05',
        decision: {
          at: '09:30:06',
          action: 'join',
          judge: '规则',
          reason: '补证',
          topic: 'A',
          owner: 'A',
          nextStep: '复核',
          expires: '收盘',
          estimateFen: 0,
          checks: null,
        },
      },
    ],
    tasks: [
      {
        key: 'A',
        company: '样例',
        question: '规模',
        at: '09:30:00',
        kind: 'morning',
        trigger: null,
        previous: null,
      },
    ],
  }
}

it('orders independent receipts, keeps assignment pending and counts the two ledgers separately', () => {
  const sample = read()
  const data = checkedIntake(sample, sample.at)
  expect(data.notes.map(n => n.key)).toEqual(['L02', 'L01'])
  expect(sample.notes[0].key).toBe('L01')
  expect(groups(data).incoming).toEqual([sample.notes[0]])
  expect(groups(data).morning).toEqual(data.tasks)
  expect(forTopic(data.notes, data.tasks[0])).toEqual([sample.notes[1]])
})

it('rejects future or unrelated evidence even in an otherwise readable service response', () => {
  const variants: ((v: Intake) => void)[] = [
    v => v.notes.push(v.notes[1]),
    v => v.tasks.push(v.tasks[0]),
    v => (v.notes[0].happened = '10:33:02'),
    v => (v.notes[0].received = '10:33:02'),
    v => (v.notes[1].decision!.at = '10:33:05'),
    v => (v.notes[1].decision!.at = '09:30:00'),
    v => (v.notes[1].decision!.action = 'open'),
    v => (v.notes[1].decision!.action = 'hold'),
    v => (v.tasks[0].company = '其他'),
    v => (v.tasks[0].at = '15:00:00'),
    v => (v.tasks[0].kind = 'wake'),
    v => (v.tasks[0].trigger = 'L02'),
    v => (v.at = '10:32:59'),
  ]
  for (const change of variants) {
    const v = read()
    change(v)
    expect(() => checkedIntake(v, '10:33:01')).toThrow()
  }
})

it('checks the date of maturity, sample size, duplicates and finding time before rendering', () => {
  const v = read()
  v.at = '16:31:00'
  v.audit = {
    frozen: '2026-12-01T08:00:00+08:00',
    draw: '16:30:00',
    reported: null,
    seed: 'v1',
    rule: '抽查',
    counts: [
      { group: '来源不足', eligible: 1, waiting: 1 },
      { group: '重复信息', eligible: 0, waiting: 0 },
      { group: '投入过高', eligible: 0, waiting: 0 },
      { group: '难以验证', eligible: 0, waiting: 0 },
    ],
    selected: [
      {
        key: 'H01',
        company: '样例',
        filed: '2026-12-10T11:12:00+08:00',
        observation: { group: '来源不足', due: '2026-12-29' },
        judge: '规则',
        source: '旧例',
        original: '同一来源',
        reason: '核实不足',
        finding: null,
      },
    ],
  }
  expect(checkedIntake(v, v.at).audit).toEqual(v.audit)
  const row = v.audit.selected[0]
  for (const mutate of [
    (x: NonNullable<Intake['audit']>) => x.selected.push(row),
    (x: NonNullable<Intake['audit']>) => (x.draw = '16:35:00'),
    (x: NonNullable<Intake['audit']>) => (x.reported = '16:31:00'),
    (x: NonNullable<Intake['audit']>) => (x.counts[0].eligible = 2),
    (x: NonNullable<Intake['audit']>) => (x.selected[0].observation.due = '2026-12-30'),
    (x: NonNullable<Intake['audit']>) =>
      (x.selected[0].finding = { state: 'kept', evidence: '核实', nextStep: '待查' }),
  ]) {
    const audit = structuredClone(v.audit)
    mutate(audit)
    expect(() => checkedIntake({ ...v, audit }, v.at)).toThrow()
  }
})
