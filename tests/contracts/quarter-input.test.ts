import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import {
  header,
  costHeader,
  decodeAccounts,
  decodeCosts,
  maxBytes,
  beforeQuarter,
  finished,
  unknown,
  loadFile,
} from '../../apps/desktop/renderer/pilot/quarterInput'
import { calendar, report, outlay } from '../../apps/desktop/renderer/pilot/quarterLedger'

const enc = (t: string) => new TextEncoder().encode(t)
const days = calendar('2026Q4')
const first = '2026Q4,OPEN,ME,200000,,,,'
const start = '2026Q4,2026-10-08,ME,192000,40000,1.25,3,1'
const one = [header, first, start].join('\n')
const complete = ['ME', 'BASE'].flatMap(book => [
  '2026Q4,OPEN,' + book + ',200000,,,,',
  ...days.map((d, i) =>
    ['2026Q4', d, book, 200000 + (book === 'ME' ? 90 : 100) * i, 40000, 5, 2, 1].join(','),
  ),
])
const all = [header, ...complete].join('\n')
const expenses = readFileSync('docs/evidence/p2/quarter-costs.csv', 'utf8')
const costFile = (...rows: string[]) => enc([costHeader, ...rows.map(x => '2026Q4,' + x)].join('\n'))
const charges = (...rows: string[]) => decodeCosts(costFile(...rows), '2026Q4')

describe('private, explicitly selected quarter CSV', () => {
  it('accepts exact anonymous closes and never fills unreported books from the example', () => {
    const input = decodeAccounts(
      enc('\ufeff' + [header, ...complete.slice().reverse()].join('\r\n') + '\r\n'),
    )
    expect(input).toEqual(decodeAccounts(enc(all)))
    expect(input.messages).toBeUndefined()
    const costs = { data: 1000, notice: 0, model: 0, infra: 2500, existing: 450000 }
    const find = (same: boolean) => report(input, costs, same).find(x => x.book === 'ME')!
    expect(find(false)).toMatchObject({
      data: { fees: 30500, pnl: 540000, complete: 61 },
      gap: null,
      increment: null,
    })
    expect(find(true)).toMatchObject({
      data: { covered: 61, plans: 122 },
      gap: -60000,
      increment: -63500,
    })
    expect(report(input, costs, true).filter(x => x.data)).toHaveLength(2)
    expect(
      report(decodeAccounts(enc(all.replace('OPEN,ME,200000', 'OPEN,ME,100000'))), costs, true).find(
        x => x.book === 'ME',
      )?.gap,
    ).toBeNull()
  })
  it('preserves a missing record without displaying a return', () => {
    const review = decodeAccounts(enc(one))
    expect(report(review, unknown, true).find(x => x.book === 'ME')).toMatchObject({
      data: { complete: 1, pnl: null, plans: null },
      increment: null,
    })
    const q = decodeAccounts(enc(one.replace('192000,40000,1.25,3,1', ',0,0,,')))
    expect(q.accounts.ME?.rows[0]).toMatchObject({
      equity: null,
      holding: 0,
      fees: 0,
      filled: null,
      plans: null,
    })
  })
  it('copies no cash, fees, IDs or personal amounts into the templates', () => {
    const text = readFileSync('docs/evidence/p2/quarter-accounts.csv', 'utf8')
    expect(text.trim().split('\n')).toHaveLength(125)
    expect(
      text
        .trim()
        .split('\n')
        .slice(1)
        .every(r => r.endsWith(',,,,,')),
    ).toBe(true)
    expect(() => decodeAccounts(enc(text))).toThrow()
    const costs = decodeCosts(enc(expenses), '2026Q4')
    expect(costs.costs).toEqual(unknown)
    expect(outlay(costs.costs)).toBeNull()
  })
  it.each([
    one + '\n' + start,
    one + '\n' + first,
    one.replace(first + '\n', ''),
    one.replace('OPEN,ME,200000', 'OPEN,ME,0'),
    one.replace('200000,,,,', '200000,0,,,'),
    one.replace('10-08', '10-01'),
    one.replace('10-08', '10-10'),
    one.replace('10-08', '02-30'),
    one.replace('10-08', '09-30'),
    one.replace('2026Q4', '2025Q4'),
    one.replace('ME', 'MINE'),
    one.replace('ME', '=ME'),
    one.replace('40000', '500000'),
    one.replace('192000', '1.000'),
    one.replace('1.25', '1e3'),
    one.replace('1.25', '-1'),
    one.replace('3,1', '3,4'),
    one.replace('3,1', '3,'),
    one.replace('3,1', ',1'),
    one.replace('3,1', '001,1'),
    one.replace('200000', '10000000000'),
    one + '\n\n',
    one + '\n\n' + start,
    one.replace('fee_yuan', 'email'),
    one.replace('ME', 'ME,123'),
    one + '\n' + Array(721).fill(start).join('\n'),
  ])('rejects invalid anonymous ledger %# without returning its contents', value => {
    expect(() => decodeAccounts(enc(value))).toThrow()
  })
  it('rejects oversize and invalid encoding before rendering records', async () => {
    expect(() => decodeAccounts(new Uint8Array(maxBytes + 1))).toThrow()
    expect(() => decodeAccounts(new Uint8Array([255]))).toThrow()
    await expect(loadFile(new File(['x'], 'ignore.txt'))).rejects.toThrow()
    await expect(loadFile(new File(['x'], '匿名.CSV'))).resolves.toEqual(enc('x'))
  })
  it('requires preregistration before the first calendar day, and completion in Shanghai', () => {
    expect(beforeQuarter('2026Q4', '2026-09-30')).toBe(true)
    for (const x of ['2026-09-31', '2026-10-01', '2027-01-01', '2026-9-2', ''])
      expect(beforeQuarter('2026Q4', x)).toBe(false)
    const end = Date.parse('2026-12-31T16:00:00Z')
    expect(finished('2026Q4', end)).toBe(true)
    expect(finished('2026Q4', end - 1)).toBe(false)
    expect(finished('2028Q4', end)).toBe(false)
  })
})

describe('actual incremental outlays, one per reference with latest revision', () => {
  it('ignores duplicates and replaces the entire previous charge, preserving zero', () => {
    const result = charges(
      'X003,2,data,50',
      'X001,1,model,0',
      'X002,1,notice,0',
      'X003,1,data,100',
      'X004,1,infra,125.12',
      'X003,2,data,50.00',
      'X005,1,existing,400',
      'X006,1,infra,0.01',
    )
    expect(result).toEqual({
      items: 6,
      corrected: 1,
      duplicates: 1,
      costs: { data: 5000, notice: 0, model: 0, infra: 12513, existing: 40000 },
    })
    expect(outlay(result.costs)).toBe(17513)
  })
  it('unknown latest amount blocks the category and overall total', () => {
    const result = charges('X001,1,model,50', 'X001,2,model,', 'X002,1,model,20')
    expect(result.costs.model).toBeNull()
    expect(outlay(result.costs)).toBeNull()
  })
  it.each([
    ['X003,1,data,2', 'X003,1,data,3'],
    ['X003,1,data,2', 'X003,2,notice,2'],
    ['X003,1,data,2', 'X003,3,data,2'],
    ['X003,2,data,2'],
    ['X002,0,model,2'],
    ['X000,1,model,0'],
    ['X002,1,unknown,2'],
    ['X001,1,infra,-1'],
    ['X001,1,data,9999999999', 'X002,1,infra,1'],
    ['X003,1,data,1.234'],
    ['tag,1,data,3'],
  ])('rejects a conflict, gap or invalid cost %#', (...lines) => {
    expect(() => charges(...lines)).toThrow()
  })
  it('rejects cross-quarter costs and contact fields', () => {
    expect(() => decodeCosts(enc(expenses), '2025Q1')).toThrow()
    expect(() => decodeCosts(enc(expenses.replace('amount_yuan', 'email')), '2026Q4')).toThrow()
  })
})
