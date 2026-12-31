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
type Round = Intake['rounds'][number]
const example: Round = {
  topic: 'A',
  frozen: '10:00:00',
  deadline: '10:28:00',
  positions: [
    {
      team: 'A',
      submitted: '10:02:00',
      manager: null,
      channel: null,
      late: null,
      status: 'sealed',
      rule: null,
      challenge: null,
      view: null,
    },
    {
      team: 'B',
      submitted: null,
      manager: null,
      channel: null,
      late: null,
      status: 'absent',
      rule: null,
      challenge: null,
      view: null,
    },
    {
      team: 'C',
      submitted: null,
      manager: null,
      channel: null,
      late: null,
      status: 'writing',
      rule: null,
      challenge: null,
      view: null,
    },
    {
      team: 'D',
      submitted: null,
      manager: null,
      channel: null,
      late: null,
      status: 'absent',
      rule: null,
      challenge: null,
      view: null,
    },
  ],
  memos: [],
}
const claim = {
  stance: 'test' as const,
  basis: '数据',
  counter: '反例',
  intent: '试算',
  nextReview: '月末',
  horizon: '本月',
  invalidated: '信号消失',
  evidence: '12 月公告',
  requestedBp: null,
}
const memo = { kind: 'director' as const, at: '10:28:00', message: '暂不动' }
function validateComparison(r: Round, at: string, changes: ((v: Round) => void)[]) {
  const v = read()
  v.at = at
  v.notes = v.notes.filter(n => n.received <= at)
  v.rounds = [r]
  expect(checkedIntake(v, at).rounds).toEqual([r])
  for (const change of changes) {
    const round = structuredClone(r)
    change(round)
    expect(() => checkedIntake({ ...v, rounds: [round] }, at)).toThrow()
  }
  expect(() => checkedIntake({ ...v, rounds: [r, r] }, at)).toThrow()
}
it('drops the whole archive if a manager or director leaks through an early response', () => {
  validateComparison(example, '10:27:59', [
    r => (r.topic = 'Z'),
    r => (r.frozen = '09:59:59'),
    r => (r.deadline = '10:27:59'),
    r => r.positions.reverse(),
    r => r.positions.pop(),
    r => (r.positions[0].submitted = '10:28:00'),
    r => (r.positions[0].submitted = '09:59:59'),
    r => (r.positions[0].view = claim),
    r => (r.positions[0].challenge = { at: '10:00:08', channel: 'deepseek' }),
    r => (r.positions[0].rule = { at: '10:05:00', limitBp: 1200, excessBp: 0 }),
    r => (r.positions[0].channel = 'openai'),
    r => (r.positions[0].manager = 'A-1'),
    r => (r.positions[0].submitted = null),
    r => (r.positions[1].team = 'C'),
    r => (r.positions[2].status = 'missed'),
    r => (r.positions[2].late = '10:29:00'),
    r => (r.positions[3].status = 'writing'),
    r => r.memos.push({ ...memo, at: '10:27:59' }),
  ])
})
it('validates identity, counterargument, late receipts and discussion order after opening', () => {
  const open = structuredClone(example)
  Object.assign(open.positions[0], {
    status: 'published',
    view: claim,
    challenge: { at: '10:00:08', channel: 'deepseek' },
    manager: 'A-1',
    channel: 'openai',
  })
  Object.assign(open.positions[2], {
    status: 'missed',
    late: '10:28:00',
    manager: 'C-1',
    channel: 'qwen',
  })
  open.memos = [memo, { kind: 'discussion', at: '10:28:05', message: '下一轮' }]
  validateComparison(open, '10:33:01', [
    r => (r.positions[0].submitted = '10:28:00'),
    r => (r.positions[0].manager = 'C-1'),
    r => (r.positions[0].view = null),
    r => (r.positions[0].challenge = null),
    r => (r.positions[0].challenge!.at = '10:02:01'),
    r => (r.positions[0].challenge!.channel = 'qwen'),
    r => (r.positions[0].view!.counter = ' '),
    r => (r.positions[0].view!.requestedBp = 1360),
    r => (r.positions[0].view!.horizon = ' '),
    r => (r.positions[0].late = '10:28:01'),
    r => (r.positions[0].status = 'sealed'),
    r => (r.positions[1].late = '10:28:01'),
    r => (r.positions[2].channel = 'openai'),
    r => (r.positions[2].late = '10:27:59'),
    r => (r.positions[2].late = '10:33:02'),
    r => (r.positions[2].view = claim),
    r => (r.memos[0].kind = 'discussion'),
    r => (r.memos[1].kind = 'director'),
    r => (r.memos[0].at = '10:27:59'),
    r => (r.memos[1].at = '10:33:02'),
    r => (r.memos[0].at = '10:28:06'),
  ])
  open.positions[0].view = { ...claim, stance: 'raise', requestedBp: 1360 }
  open.positions[0].rule = { at: '10:05:12', limitBp: 1200, excessBp: 160 }
  validateComparison(open, '10:33:01', [
    r => (r.positions[0].rule = null),
    r => (r.positions[0].rule!.limitBp = 1300),
    r => (r.positions[0].rule!.at = '10:01:59'),
    r => (r.positions[0].rule!.at = '10:28:00'),
    r => (r.positions[0].rule!.excessBp = 0),
    r => (r.positions[0].view!.requestedBp = 1360.5),
  ])
})
