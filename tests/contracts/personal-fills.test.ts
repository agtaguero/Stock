import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { CohortIssue } from '../../apps/desktop/renderer/pilot/cohortInput'
import { compareActions } from '../../apps/desktop/renderer/pilot/personalActions'
import { decodeActions, decisionCsv, editChoice } from '../../apps/desktop/renderer/pilot/personalInput'
import {
  choiceFromFills,
  FillIssue,
  maxFills,
  summarizeFills,
  type FillDraft,
} from '../../apps/desktop/renderer/pilot/personalFills'

const sessions = new Set(
  readFileSync('tests/performance/fixtures/cohort-sessions.txt', 'utf8').trim().split('\n'),
)
const files = ['plans', 'prints', 'views', 'actions'].map(name =>
  readFileSync('docs/evidence/p2/cohort-' + name + '.csv'),
)
const entries = decodeActions(files, sessions)
const plan = entries[0].viewed.plan
const a = { time: '093130', shares: '100', price: '20.30' }
const b = { time: '09:33:05', shares: '200', price: '20.36' }
const two = [a, b]
const total = (rows: FillDraft[], fee = '', ordered = '500') =>
  summarizeFills(plan, '09:31:11', ordered, rows, fee)
const choice = (index = 0, fee = '5.09') =>
  choiceFromFills(entries[index].viewed.plan, 'phone', '093111', '09:42:40', '500', two, fee)

it('matches the aggregate of two fills exactly, leaving the original 13 columns and simulations unchanged', () => {
  const value = choice()
  expect(value.summary).toEqual({
    filled: 300,
    amount: 610200,
    averageMilli: 20340,
    fee: 509,
    state: 'partial',
  })
  expect(value.choice).toEqual(entries[0].choice)
  const updated = [{ ...entries[0], choice: value.choice }, ...entries.slice(1)]
  expect(decisionCsv(updated)).toBe(files[3].toString())
  const changed = [updated[0], { ...entries[1], choice: choice(1, '').choice }, ...entries.slice(2)]
  const text = decisionCsv(changed)
  expect(text.split('\n')[2]).toBe('S019,P002,1,2027-01-05,sell,phone,order,71,760,500,300,610200,')
  expect(decodeActions([...files.slice(0, 3), Buffer.from(text)], sessions)).toEqual(changed)
  const control = compareActions(entries, 200000, 'both')[1]
  const after = compareActions(changed, 200000, 'both')[1]
  expect(after.replay).toEqual(control.replay)
  expect(after.rows[0]).toMatchObject({ delta: -130, state: 'partial', reason: 'paired' })
  expect(after.summary.all.fees).toEqual([7, 3151, 4])
})

it('keeps unknown, known zero, partial, full and the single order fee separate', () => {
  expect(editChoice(plan, 'phone', 'order', '093111', '093112', '500')).toMatchObject({
    filled: null,
    amount: null,
    fee: null,
  })
  expect(editChoice(plan, 'phone', 'order', '093111', '093112', '500', '0', '0', '0')).toMatchObject({
    filled: 0,
    amount: 0,
    fee: 0,
  })
  expect(total([a])).toMatchObject({ filled: 100, amount: 203000, state: 'partial', fee: null })
  expect(total(two, '0', '300')).toMatchObject({ state: 'complete', fee: 0, amount: 610200 })
  expect(total(two, '5.09')).toMatchObject({ fee: 509, amount: 610200 })
  expect(total(two, '9999999.99')).toMatchObject({ fee: 999999999 })
  for (const value of ['10000000', '1.000', '-1', '00', '3e2', '0.00 ', '0,10'])
    expect(() => total(two, value)).toThrow(FillIssue)
  expect(() => total([])).toThrow(CohortIssue)
})

it('preserves integer gross amounts and rounds only the displayed per-share price, including a half milli', () => {
  const mix = [
    { ...a, price: '20.00', shares: '19' },
    { ...b, price: '20.01', shares: '1' },
  ]
  expect(total(mix)).toMatchObject({ filled: 20, amount: 40001, averageMilli: 20001 })
  expect(total([{ ...a, price: '20.00', shares: '20' }, mix[1]])).toMatchObject({
    amount: 42001,
    averageMilli: 20000,
  })
  const high = { low: 10, high: 1_000_000 }
  const row = { ...a, shares: '1000000', price: '10000.00' }
  expect(summarizeFills(high, '093111', '1000000', [row])).toMatchObject({
    amount: 10 ** 12,
    averageMilli: 10_000_000,
    state: 'complete',
  })
  expect(() => summarizeFills(high, '093111', '1000000', [{ ...row, price: '10000.01' }])).toThrow(
    FillIssue,
  )
  for (const n of [NaN, Infinity, 1000001, 999999.5, Number.MAX_SAFE_INTEGER])
    expect(() => summarizeFills({ ...high, high: n }, '093111', '1000000', [row])).toThrow(CohortIssue)
})

it('checks every price against both inclusive bounds before adding, never against the team limit', () => {
  expect(
    total([
      { ...a, price: '19' },
      { ...b, price: '22.0' },
    ]),
  ).toMatchObject({ amount: 630000 })
  for (const price of [
    '18.99',
    '22.01',
    '2030',
    '20.300',
    '0',
    '02.00',
    '1e1',
    '20,30',
    '20.',
    '+20',
    ' 20',
    '２０',
    '',
    '9'.repeat(5000),
  ]) {
    expect(() => total([{ ...a, price }, b])).toThrow(FillIssue)
  }
  expect(() =>
    total([
      { ...a, price: '18.99' },
      { ...b, price: '21.01' },
    ]),
  ).toThrow(/第 1 笔/)
})

it('accepts same-second distinct fills, never sorts, and cannot infer that matching triples are duplicates', () => {
  expect(
    total([
      { ...a, time: '093111' },
      { ...b, time: '09:31:11' },
    ]),
  ).toMatchObject({ filled: 300 })
  expect(total([a, { ...a, price: '20.31' }, { ...a, shares: '101' }])).toMatchObject({ filled: 301 })
  expect(() => total([a, { ...a, price: '20.31' }, { ...a, time: '09:31:30', price: '20.3' }])).toThrow(
    /第 3 笔.*无法判断是否重复/,
  )
  expect(() => total([b, a])).toThrow(/第 2 笔.*上一笔/)
  expect(() => total([{ ...a, time: '09:31:10' }])).toThrow(/早于本人决定/)
  expect(() =>
    total([
      { ...a, time: '09:31:11' },
      { ...b, time: '09:31:11', shares: '401' },
    ]),
  ).toThrow(/累计/)
})

it('limits the day, not the simulated stop or manual log time, and rejects malformed clocks', () => {
  const start = { ...a, time: '093000' },
    last = { ...b, time: '23:00:00' }
  expect(choiceFromFills(plan, 'email', '09:30:00', '093000', '300', [start, last]).summary.state).toBe(
    'complete',
  )
  for (const time of [
    '09:29:59',
    '23:00:01',
    '09:32:60',
    '09:99:00',
    '93200',
    '09:32',
    '0932:00',
    '09:32:00 ',
    '2027-01-04 09:32:00',
    '',
  ]) {
    expect(() => total([{ ...a, time }])).toThrow(FillIssue)
  }
  expect(() => choiceFromFills(plan, 'phone', '093111', '093110', '500', two)).toThrow(CohortIssue)
  expect(() => choiceFromFills(plan, 'both', '093111', '093111', '500', two)).toThrow(CohortIssue)
})

it('rejects oversized, overfilled, invalid and incomplete drafts without exposing arbitrary input', () => {
  expect(maxFills).toBe(32)
  const rows = Array.from({ length: 32 }, (_, i) => ({
    ...a,
    shares: '1',
    time: '0932' + String(i).padStart(2, '0'),
  }))
  expect(total(rows, '', '32')).toMatchObject({ amount: 64960, filled: 32, state: 'complete' })
  expect(() => total([...rows, b])).toThrow(/32/)
  expect(() => total(two, '', '299')).toThrow(/第 2 笔.*累计/)
  for (const value of ['0', '-1', '1.5', '001', '1000001', '1,000', '', '9'.repeat(5000)]) {
    expect(() => total([{ ...a, shares: value }])).toThrow(FillIssue)
    expect(() => total(two, '', value)).toThrow(FillIssue)
  }
  for (const field of ['price', 'shares', 'time']) {
    try {
      total([a, { ...b, [field]: 'fixture-only' }])
      throw Error('invalid row accepted')
    } catch (error) {
      expect(error).toMatchObject({ index: 1, field })
      expect((error as Error).message).not.toContain('fixture-only')
    }
  }
})
