import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { it, expect } from 'vitest'
import {
  clockText,
  seconds,
  localReading,
  decodeNotebook,
  serialize,
  openNotebook,
  joined,
  fromTimes,
  routes,
  type Line,
} from '../../apps/desktop/renderer/pilot/viewClock'
import { compareViews } from '../../apps/desktop/renderer/pilot/channelRead'
import { capitals, modes, waits } from '../../apps/desktop/renderer/pilot/cohortLedger'
import { CohortIssue } from '../../apps/desktop/renderer/pilot/cohortInput'
import ref from '../../docs/evidence/p2/read-times.json'

const sessions = new Set(
  readFileSync('tests/performance/fixtures/cohort-sessions.txt', 'utf8').trim().split('\n'),
)
const [plans, prints, views] = ['plans', 'prints', 'views'].map(k =>
  readFileSync('docs/evidence/p2/cohort-' + k + '.csv'),
)
const decode = (...files: Uint8Array[]) => decodeNotebook(files, sessions)
const bare = decode(views)
const full = decode(plans, prints, views)
const digest = (s: string) => createHash('sha256').update(s).digest('hex')

it('converts every second by two clock formats without relying on the host timezone', () => {
  for (let sec = 0; sec <= 48600; sec++) {
    const t = clockText(sec)
    if (seconds(t) !== sec || seconds(t.replaceAll(':', '')) !== sec) throw Error('clock mismatch')
  }
  expect([clockText(0), clockText(48600)]).toEqual(['09:30:00', '23:00:00'])
  for (const t of [
    '09:29:59',
    '23:00:01',
    '24:00:00',
    '24:00:01',
    '24:01:00',
    '09:60:00',
    '23:59:60',
    '93010',
    '1:30:00',
    '10:0000',
    '1000:00',
    '０９３０２２',
    ' 093022',
    '093022\n',
    '+93022',
    '1e0005',
    '',
    '0',
  ])
    expect(() => seconds(t)).toThrow(CohortIssue)
  for (const n of [NaN, Infinity, 0.5, -1, 48601]) expect(() => clockText(n)).toThrow(CohortIssue)
})

it('accepts a deliberate same-date device stamp, never backdates a later click', () => {
  const stamp = (s: string) => localReading('2027-01-04', Date.parse('2027-01-04T' + s + 'Z'))
  expect(stamp('01:30:00.999')).toBe('09:30:00')
  expect(stamp('15:00:00')).toBe('23:00:00')
  expect(() => stamp('15:00:01')).toThrow(CohortIssue)
  expect(() => stamp('16:00:00')).toThrow(CohortIssue)
  expect(() => stamp('01:29:59')).toThrow(CohortIssue)
})

it('publishes only the eight fields and keeps unknown distinct from 09:30:00', () => {
  const blank = serialize(full, true)
  expect(blank).toEqual(serialize(decode(prints, plans)))
  expect(blank).not.toMatch(/price|2050|[a-z]{4}@(?!$)/)
  for (const s of blank.trim().split('\n').slice(1))
    expect(s).toMatch(/^S019,P[0-9]{3},[12],2027-0[12]-[0-9]{2},,,,\s*$/)
  const book = decode(Buffer.from('\ufeff' + blank.replaceAll('\n', '\r\n')))
  expect(() => joined(book)).toThrow(CohortIssue)
  const line = book.lines[2]
  expect(line.phone).toBeNull()
  line.phone = fromTimes(line, 'phone', '093000', '093000')
  expect(serialize(book)).toContain('S019,P003,1,2027-01-06,0,0,,')
  expect(decode(Buffer.from(serialize(book))).lines[2].phone).toEqual({ seen: 0, recorded: 0 })
})

it('re-enters 20 rows from clocks and preserves every original and delayed result in 48 cases', () => {
  const written = decode(Buffer.from(serialize(full, true)))
  for (const [i, row] of bare.lines.entries())
    for (const route of routes) {
      const value = row[route]
      written.lines[i][route] = fromTimes(
        written.lines[i],
        route,
        value ? clockText(value.seen).replaceAll(':', '') : '',
        value ? clockText(value.recorded) : '',
      )
    }
  const raw = serialize(written)
  expect(Buffer.from(raw)).toEqual(views)
  const items = joined(decode(prints, Buffer.from(raw), plans))
  expect(items).toEqual(joined(full))
  let count = 0
  for (const capital of capitals)
    for (const mode of modes) {
      const result = compareViews(items, capital, mode)
      for (const wait of waits) {
        if (!wait) continue
        const expected = ref.runs.find(
          r => r.capital === capital && r.source === mode && r.wait === wait,
        )!
        const { rows, summary, fees, final } = result[wait]
        expect(digest(JSON.stringify(rows))).toBe(expected.sha256)
        expect({ summary, fees, final }).toEqual({
          summary: expected.summary,
          fees: expected.fees,
          final: expected.final,
        })
        count++
      }
    }
  expect(count).toBe(48)
})

it('rejects cross-channel use, failed delivery, missing half and reversed times', () => {
  const row: Line = full.lines[0]
  expect(fromTimes(row, 'phone', '093010', '093012')).toEqual({ seen: 10, recorded: 12 })
  expect(() => fromTimes(row, 'email', '093010', '093012')).toThrow(/送达/)
  expect(() => fromTimes(row, 'phone', '093010', '')).toThrow(CohortIssue)
  expect(() => fromTimes(row, 'email', '', '093013')).toThrow(CohortIssue)
  expect(() => fromTimes(row, 'phone', '093021', '093020')).toThrow(CohortIssue)
  const failed = full.lines.find(v => v.plan?.email.known != null && v.plan.email.delivered === null)!
  expect(failed).toBeTruthy()
  expect(() => fromTimes(failed, 'email', '094000', '094001')).toThrow(/失败/)
  expect(fromTimes(failed, 'email', '', '')).toBeNull()
  const unknown = full.lines[4]
  expect(unknown.plan?.email.known).toBeNull()
  expect(fromTimes(unknown, 'email', '093115', '093119')).toEqual(unknown.email)
  const tamper = Buffer.from(views.toString().replace('68,70,95,99', '9,70,95,99'))
  expect(decode(tamper).lines[0].phone?.seen).toBe(9)
  expect(() => decode(plans, prints, tamper)).toThrow(CohortIssue)
})

it('fails closed on foreign keys, bad days, formula fragments, extra or malformed files', async () => {
  for (const [a, b] of [
    ['P002', 'P001'],
    ['S019', 'S020'],
    ['P001', 'Q001'],
    ['P001,1', 'P001,00'],
    ['P001,1', 'P001,100'],
    ['01-05', '01-04'],
    ['01-05', '01-03'],
    ['01-04', '01-09'],
    ['68,70', '=1,70'],
    ['68,70', '068,70'],
    ['68,70', '70,68'],
    ['68,70', '1,'],
    ['68,70', '68,48601'],
    ['68,70', '68,70,3'],
    ['68,70', '1.1,70'],
  ]) {
    expect(() => decode(Buffer.from(views.toString().replace(a, b)))).toThrow(CohortIssue)
  }
  const header = views.toString().split('\n')[0]
  const rows = Array.from(sessions)
    .filter(d => d > '2025-01-02')
    .sort()
    .slice(0, 121)
    .map((day, i) => 'S111,P' + (i + 100) + ',1,' + day + ',,,,')
  expect(decode(Buffer.from([header, ...rows.slice(0, 120)].join('\n'))).lines).toHaveLength(120)
  for (const f of [
    [],
    [Buffer.from([255])],
    [plans],
    [prints],
    [views, views],
    [views, prints, plans, plans],
    [Buffer.from(header)],
    [Buffer.from([header, ...rows].join('\n'))],
  ])
    expect(() => decode(...f)).toThrow(CohortIssue)
  for (const f of [
    { name: 'x.csv', size: 262145 },
    { name: 'x.csv', size: 0 },
    { name: 'x.txt', size: 2 },
  ])
    await expect(openNotebook([f as File], sessions)).rejects.toThrow(CohortIssue)
})
