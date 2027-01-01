import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { it, expect } from 'vitest'
import { decodeViews, loadViews, noteHeader } from '../../apps/desktop/renderer/pilot/channelNotes'
import { compareViews } from '../../apps/desktop/renderer/pilot/channelRead'
import { CohortIssue } from '../../apps/desktop/renderer/pilot/cohortInput'
import { capitals, modes, waits } from '../../apps/desktop/renderer/pilot/cohortLedger'
import ref from '../../docs/evidence/p2/read-times.json'

const sessions = new Set(
  readFileSync('tests/performance/fixtures/cohort-sessions.txt', 'utf8').trim().split('\n'),
)
const [plans, prints, views] = ['plans', 'prints', 'views'].map(k =>
  readFileSync('docs/evidence/p2/cohort-' + k + '.csv'),
)
const digest = (v: Uint8Array | string) => createHash('sha256').update(v).digest('hex')
const sample = decodeViews([views, prints, plans], sessions)

it('locks the complete calendar, sheets, combinations and order', () => {
  expect([plans, prints, views].map(digest)).toEqual(ref.hashes)
  expect(ref.runs).toHaveLength(48)
  expect(sample).toHaveLength(20)
  for (const order of [
    [plans, views, prints],
    [prints, views, plans],
    [prints, plans, views],
    [plans, prints, views],
    [views, plans, prints],
  ])
    expect(decodeViews(order, sessions)).toEqual(sample)
  const windows = Buffer.from('\uFEFF' + views.toString().replaceAll('\n', '\r\n'))
  expect(decodeViews([plans, prints, windows], sessions)).toEqual(sample)
})

for (const capital of capitals)
  for (const mode of modes) {
    it('checks both rolling histories in all waits · ' + capital + ' · ' + mode, () => {
      const result = compareViews(sample, capital, mode)
      for (const wait of waits) {
        if (!wait) continue
        const expected = ref.runs.filter(
          v => v.capital === capital && v.source === mode && v.wait === wait,
        )
        expect(expected).toHaveLength(1)
        const { rows, summary, fees, final } = result[wait]
        expect(digest(JSON.stringify(rows))).toBe(expected[0].sha256)
        expect({ summary, fees, final }).toEqual({
          summary: expected[0].summary,
          fees: expected[0].fees,
          final: expected[0].final,
        })
      }
    })
  }

it('keeps late, absent and unverified notes distinct from provider failure', () => {
  const r = compareViews(sample, 200000, 'both')[1]
  expect(r.rows[8]).toMatchObject({ reason: 'late', seen: { start: null }, base: { filled: 1400 } })
  expect(r.rows[17].reason).toBe('missing')
  expect(r.rows[2].reason).toBe('failed')
  expect(r.rows[4].reason).toBe('unconfirmed')
  expect(r.rows[7].seen).toMatchObject({ via: 'both', start: 90 })
  expect(r.rows[10]).toMatchObject({
    base: { via: 'phone', start: 70 },
    seen: { via: 'email', start: 100 },
  })
  expect(r.rows[11]).toMatchObject({ base: { filled: 1300 }, seen: { filled: 100 } })
  expect(r.summary.all.phone.orphan).toBe(2)
  expect(r.summary.all.email.proofOnly).toBe(2)
  const s = compareViews([sample[1], sample[3]], 100000, 'email')[1]
  expect(s.summary.buy.total).toBe(0)
  expect(s.summary.all.phone).toMatchObject({ source: 0, arrival: null, seen: null })
  expect(s.rows.every(v => v.reason === 'no_source_order')).toBe(true)
})

it('never silently discards bad rows or reports file names and input text', async () => {
  const body = views.toString()
  const change = (a: string, b: string) => Buffer.from(body.replace(a, b))
  const errors = [
    Buffer.from(noteHeader),
    Buffer.concat([views, views]),
    Buffer.alloc(256 * 1024 + 1),
    change('P001', 'P002'),
    change('S019', 'S029'),
    change('P001,1', 'P001,2'),
    change('01-04', '01-05'),
    change('68,70', ',' + '70'),
    change('68,70', '68,'),
    change('68,70', '08,70'),
    change('68,70', '6,70'),
    change('68,70', '68,67'),
    change('68,70', '68,48601'),
    change('68,70', '68,0,0'),
    change('68,70', 'SECRET,70'),
    change('68,70', '=68,70'),
    change('01-06,,,,', '01-06,20,21,,'),
    Buffer.concat([views, Buffer.from([255])]),
  ]
  for (const v of errors) {
    expect(() => decodeViews([plans, v, prints], sessions)).toThrow(CohortIssue)
    expect(() => decodeViews([plans, v, prints], sessions)).not.toThrow(/SECRET/)
  }
  for (const bad of [
    [],
    [plans, views],
    [plans, views, plans],
    [views, views, prints],
    [views, prints, plans, views],
  ])
    expect(() => decodeViews(bad, sessions)).toThrow(CohortIssue)
  const f = new File(['x'], 'SECRET.csv')
  await expect(loadViews([f, f, f], sessions)).rejects.toThrow(CohortIssue)
  await expect(loadViews([f], sessions)).rejects.toThrow('三份')
})

it('separates seeing from learning even if both routes have a note', () => {
  const p = sample[0]
  const item = { ...p, phone: { seen: 69, recorded: 100 }, email: { seen: 80, recorded: 80 } }
  const r = compareViews([item], 100000, 'both')[1].rows[0]
  expect(r.seen).toMatchObject({ start: 100, via: 'both' })
  expect(r.base).toMatchObject({ start: 70, via: 'phone' })
  const missing = { ...p, phone: null, email: null }
  expect(compareViews([missing], 100000, 'both')[1].summary.all.missing).toBe(1)
})
