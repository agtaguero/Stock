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
