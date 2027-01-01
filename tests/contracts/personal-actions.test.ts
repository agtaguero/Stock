import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { compareActions, priceDelta } from '../../apps/desktop/renderer/pilot/personalActions'
import {
  decodeActions,
  loadActions,
  editChoice,
  decisionCsv,
  openPersonal,
} from '../../apps/desktop/renderer/pilot/personalInput'
import { compareViews } from '../../apps/desktop/renderer/pilot/channelRead'
import { capitals, modes, waits } from '../../apps/desktop/renderer/pilot/cohortLedger'
import { CohortIssue } from '../../apps/desktop/renderer/pilot/cohortInput'
import ref from '../../docs/evidence/p2/personal-actions.json'
const sessions = new Set(
  readFileSync('tests/performance/fixtures/cohort-sessions.txt', 'utf8').trim().split('\n'),
)
const files = ['plans', 'prints', 'views', 'actions'].map(name =>
  readFileSync('docs/evidence/p2/cohort-' + name + '.csv'),
)
const digest = (x: string | Uint8Array) => createHash('sha256').update(x).digest('hex')
const read = (b: Uint8Array) => decodeActions([b, ...files.slice(0, 3)], sessions)
const data = read(files[3])
const input = files[3].toString()
const edit = (num: number, patch: Record<string, string>) => {
  const rows = input.split('\n')
  const cells = rows[num].split(',')
  for (const [i, cell] of Object.entries(patch)) cells[Number(i)] = cell
  rows[num] = cells.join(',')
  return Buffer.from(rows.join('\n'))
}
it('binds four tables and recognises every selection order, including BOM and CRLF', () => {
  expect(files.map(digest)).toEqual(ref.hashes)
  const permutations = (items: Buffer[]): Buffer[][] =>
    items.length
      ? items.flatMap((item, i) =>
          permutations(items.filter((_, j) => j !== i)).map(tail => [item, ...tail]),
        )
      : [[]]
  const all = permutations(files)
  expect(all).toHaveLength(24)
  for (const order of all) expect(decodeActions(order, sessions)).toEqual(data)
  expect(read(Buffer.from('\uFEFF' + input.replaceAll('\n', '\r\n')))).toEqual(data)
  expect(read(Buffer.from(input.trimEnd()))).toEqual(data)
})
for (const capital of capitals)
  for (const mode of modes) {
    it('independently matches all actions and keeps both ledgers · ' + capital + ' ' + mode, () => {
      const result = compareActions(data, capital, mode)
      const replay = compareViews(
        data.map(x => x.viewed),
        capital,
        mode,
      )
      const none = compareActions(
        data.map(x => ({ ...x, choice: null })),
        capital,
        mode,
      )
      for (const wait of waits) {
        if (!wait) continue
        const expected = ref.runs.filter(
          v => v.capital === capital && v.source === mode && v.wait === wait,
        )
        expect(expected).toHaveLength(1)
        const r = result[wait]
        expect(digest(JSON.stringify(r.rows))).toEqual(expected[0].sha256)
        expect(r.summary).toEqual(expected[0].summary)
        expect(r.replay).toEqual(replay[wait])
        expect(none[wait].replay).toEqual(replay[wait])
        expect(none[wait].summary.all.fees).toEqual([0, null, 0])
        expect(none[wait].rows.every(r => r.delta === null && r.reason === 'blank')).toBe(true)
      }
    })
  }
it('retains two real zero fields, a tie, missing reading, late notes, non-orders and another earlier route', () => {
  const r = compareActions(data, 200000, 'both')
  expect(r[1].summary.all.fees).toEqual([8, 3151, 3])
  expect(r[1].rows[0]).toMatchObject({ state: 'partial', delta: -130, ready: 70, lag: 3 })
  expect(r[1].rows[1]).toMatchObject({ state: 'unfilled', reason: 'same', delta: null })
  expect(data[1].choice).toMatchObject({ amount: 0, fee: 0 })
  expect(r[1].rows[7]).toMatchObject({ state: 'skip', reason: 'paired' })
  expect(r[1].rows[8]).toMatchObject({ state: 'complete', reason: 'expired', delta: null, late: true })
  expect(r[1].rows[17]).toMatchObject({ state: 'pending', reason: 'unseen', delta: null })
  expect(r[1].rows[18].reason).toBe('late')
  expect(r[5].rows[14]).toMatchObject({ ready: 335, reason: 'other' })
  expect(r[5].replay.rows[14].seen.start).toBe(310)
  expect(compareActions(data, 200000, 'email')[5].rows[14].reason).toBe('paired')
  const sell = compareActions([data[1]], 200000, 'both')[1]
  expect(sell.rows[0].reason).toBe('unissued')
  expect(sell.summary.buy.times).toBeNull()
  const missing = read(edit(3, { 5: 'phone', 6: 'skip', 7: '60', 8: '61' }))
  expect(compareActions(missing, 200000, 'phone')[1].rows[2].reason).toBe('failed')
})
it('uses exact integer products and rounds the signed price difference only once', () => {
  expect(priceDelta(2001, 20, 2000, 20)).toBe(1)
  expect(priceDelta(2000, 20, 2001, 20)).toBe(-1)
  expect(priceDelta(10000, 99, 9999, 99)).toBe(0)
  expect(priceDelta(999999999999, 1000000, 999998949999, 999999)).toBe(1)
  expect(priceDelta(999998949999, 999999, 999999999999, 1000000)).toBe(-1)
  const plans = Buffer.from(files[0].toString().replace('1900,2200', '1900,1000000'))
  const max = (v: string) =>
    decodeActions(
      [plans, files[1], files[2], edit(1, { 9: '1000000', 10: '1000000', 11: v, 12: '999999999' })],
      sessions,
    )
  expect(max('1000000000000')[0].choice?.amount).toBe(10 ** 12)
  expect(() => max('1000000000001')).toThrow(CohortIssue)
})
it('unambiguously distinguishes the decision second from the later handwritten log', () => {
  for (const [decision, logged, reason] of [
    [69, 70, 'early'],
    [70, 71, 'same'],
    [71, 1499, 'paired'],
    [71, 1500, 'late'],
    [1499, 1500, 'late'],
    [1500, 1500, 'after'],
  ] as const) {
    const table = read(edit(1, { 7: String(decision), 8: String(logged) }))
    expect(compareActions(table, 200000, 'both')[1].rows[0].reason).toBe(reason)
  }
})
it('rejects mixed keys and ambiguous cells without disclosing personal files', async () => {
  const mutations: Record<string, string>[] = [
    { 0: 'S011' },
    { 1: 'P002' },
    { 2: '2' },
    { 3: '2027-01-05' },
    { 4: 'sell' },
    { 5: 'both' },
    { 6: 'skip' },
    { 7: '070' },
    { 7: '-1' },
    { 7: '=0' },
    { 7: '7e1' },
    { 7: '761' },
    { 8: '48601' },
    { 9: '0' },
    { 9: '1000001' },
    { 10: '501' },
    { 10: '0' },
    { 11: '' },
    { 11: '569999' },
    { 11: '660001' },
    { 11: '01' },
    { 12: '1000000000' },
    { 12: '0,0' },
    { 10: '', 11: '' },
  ]
  const invalid = [
    Buffer.from(input + '\n'),
    Buffer.from(input + input),
    Buffer.from(input.slice(0, input.lastIndexOf('S019'))),
    new Uint8Array(262145),
    Buffer.from([0xff]),
    Buffer.from(input.replace('760', 'x@example.invalid')),
    edit(3, { 10: '0' }),
    edit(5, { 11: '0' }),
    edit(13, { 12: '0' }),
    ...mutations.map(change => edit(1, change)),
  ]
  for (const input of invalid) {
    expect(() => read(input)).toThrow(CohortIssue)
    expect(() => read(input)).not.toThrow(/x@example|S019|610200/)
  }
  expect(() => decodeActions(files.slice(1), sessions)).toThrow(CohortIssue)
  expect(() => decodeActions([...files.slice(0, 3), files[0]], sessions)).toThrow(CohortIssue)
  const local = files.map(f => new File([f], 'private.csv'))
  await expect(loadActions(local, sessions)).resolves.toEqual(data)
  await expect(
    loadActions([...local.slice(1), new File([files[0]], 'private.txt')], sessions),
  ).rejects.toThrow(CohortIssue)
})

it('only exports the local decision sheet on request and preserves empty fields', async () => {
  const local = files.map(b => new File([b], 'anonymous.csv'))
  expect(decisionCsv(await openPersonal(local, sessions))).toBe(input)
  const draft = await openPersonal(local.slice(0, 3), sessions)
  expect(draft.every(v => v.choice === null)).toBe(true)
  expect(read(Buffer.from(decisionCsv(draft)))).toEqual(draft)
  await expect(openPersonal(local.slice(0, 2), sessions)).rejects.toThrow(CohortIssue)
  const plan = draft[0].viewed.plan
  const entry = (value: string, fee = '') =>
    editChoice(plan, 'phone', 'order', '093111', '09:38:05', '200', '100', value, fee)
  expect(entry('2040.1', '0')).toMatchObject({ amount: 204010, fee: 0, decision: 71, logged: 485 })
  expect(entry('2040.01')).toMatchObject({ amount: 204001, fee: null })
  for (const value of [
    '',
    '-2040',
    '02040',
    '2040.001',
    '2040.',
    '2,040',
    '2040元',
    '1e3',
    '2040\n',
    ' 2040',
    '2040  ',
  ])
    expect(() => entry(value)).toThrow(CohortIssue)
  expect(() => entry('2040', '10000000.00')).toThrow(CohortIssue)
  expect(() => editChoice(plan, 'phone', 'skip', '093111', '093110')).toThrow(CohortIssue)
  expect(() => editChoice(plan, 'email', 'skip', '093111', '093112', '0')).toThrow(CohortIssue)
  draft[0] = { ...draft[0], choice: entry('2040.10', '0.02') }
  expect(read(Buffer.from(decisionCsv(draft)))).toEqual(draft)
  expect(decisionCsv(draft).split('\n')[1]).toBe(
    'S019,P001,1,2027-01-04,buy,phone,order,71,485,200,100,204010,2',
  )
  expect(decisionCsv(data)).toBe(input)
})
