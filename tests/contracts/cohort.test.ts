import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { decodePair, CohortIssue, maxBytes } from '../../apps/desktop/renderer/pilot/cohortInput'
import {
  activation,
  capitals,
  compare,
  modes,
  outcomes,
  waits,
} from '../../apps/desktop/renderer/pilot/cohortLedger'
import reference from '../../docs/evidence/p2/cohort.json'

const sessions = new Set(
  readFileSync('tests/performance/fixtures/cohort-sessions.txt', 'utf8').trim().split('\n'),
)
const first = readFileSync('docs/evidence/p2/cohort-plans.csv')
const second = readFileSync('docs/evidence/p2/cohort-prints.csv')
const digest = (text: Uint8Array | string) => createHash('sha256').update(text).digest('hex')
const cases = decodePair(first, second, sessions)

describe('B-LAG independent whole-path check', () => {
  it('binds each ledger to these particular inputs', () => {
    expect(reference.files).toEqual([first, second].map(digest))
    expect(reference.outcomes).toEqual(outcomes)
    expect(reference.runs).toHaveLength(52)
    expect(cases).toHaveLength(20)
    expect(cases.flatMap(x => x.tape)).toHaveLength(77)
    expect(decodePair(second, first, sessions)).toEqual(cases)
    expect(
      decodePair(Buffer.from('\ufeff' + first.toString().replaceAll('\n', '\r\n')), second, sessions),
    ).toEqual(cases)
  })
  for (const capital of capitals)
    for (const mode of modes) {
      it(
        capital + ' / ' + mode + ' reproduces every fen, step and outcome of the Python reference',
        () => {
          const paths = compare(cases, capital, mode)
          expect(paths).toHaveLength(5)
          for (const [i, wait] of waits.entries()) {
            const source = reference.runs.filter(
              x => x.capital === capital && x.mode === (wait === 0 ? 'both' : mode) && x.wait === wait,
            )
            expect(source).toHaveLength(1)
            const { final, fees, rows, counts } = paths[i]
            expect({ final, fees, counts, ledgerSha256: digest(JSON.stringify(rows)) }).toEqual({
              final: source[0].final,
              fees: source[0].fees,
              counts: source[0].counts,
              ledgerSha256: source[0].ledgerSha256,
            })
          }
        },
      )
    }
  it('keeps channel clocks together and uses the first authorized start', () => {
    expect(activation(cases[6], 1, 'phone')).toEqual({ status: 'ready', via: 'phone', start: 110 })
    expect(activation(cases[6], 1, 'both')).toEqual({ status: 'ready', via: 'email', start: 100 })
    expect(activation(cases[6], 5, 'both')).toEqual({ status: 'ready', via: 'phone', start: 310 })
    expect(activation(cases[5], 1, 'both').status).toBe('expired')
    expect(activation(cases[9], 1, 'both').status).toBe('unconfirmed')
    expect(activation(cases[9], 1, 'phone').status).toBe('failed')
    expect(activation(cases[12], 1, 'both').status).toBe('unconfirmed')
  })
  it('skips a non-existent source order and never imputes a missing mark', () => {
    const sell = compare([cases[1]], 200000, 'email')
    expect(sell[0].rows[0].status).toBe('no_position')
    expect(sell[1].rows[0]).toMatchObject({
      status: 'no_source_order',
      ordered: null,
      start: null,
      fees: null,
    })
    const blind = compare(
      cases.map(c => ({ ...c, close: null })),
      200000,
      'both',
    )
    expect(blind[1].final).toBeNull()
    expect(blind[1].rows[3].value).toBe(blind[1].rows[3].cash)
    expect(blind[1].fees).toBe(12695)
    const noCash = compare([{ ...cases[0], limit: 1000000, high: 1000000 }], 100000, 'both')
    expect(noCash[0].rows[0].status).toBe('no_cash')
    expect(noCash[1].rows[0].status).toBe('no_source_order')
  })
  it('stops before exposing partial, mixed or truncated results', () => {
    for (const [a, b] of [
      [first, first],
      [second, second],
      [first, new Uint8Array(maxBytes + 1)],
      [Buffer.from([255]), second],
      [first, second.subarray(0, -13)],
      [first, Buffer.concat([second, Buffer.from('\n')])],
    ]) {
      expect(() => decodePair(a, b, sessions)).toThrow(CohortIssue)
    }
    for (const [from, to] of [
      ['buy', 'short'],
      ['P002', 'P001'],
      ['2053', '2.00'],
      ['2053', '+2053'],
      ['2053', '0'],
      ['2053', '2300'],
      ['10,10,40', 'unknown,10,40'],
      ['10,10,40', '10,9,40'],
      ['10,10,40', 'failed,,40'],
      ['2027-01-04', '2027-01-02'],
      ['2027-01-04', '2027-01-05'],
      ['2027-01-04', '20270104'],
      ['10,10,40', '10,10,040'],
      ['2053', '<tag>'],
      ['2053', '2000 '],
    ]) {
      expect(() =>
        decodePair(Buffer.from(first.toString().replace(from, to)), second, sessions),
      ).toThrow(CohortIssue)
    }
    for (const [from, to] of [
      ['S019', 'S888'],
      ['P001', 'P018'],
      ['P001,1', 'P001,2'],
      ['2027-01-04', '2027-01-05'],
      ['trading', 'trade'],
      ['print', 'ok'],
      ['3000', '100000001'],
      [',1,1,1,', ',1,1,81,'],
      [',1,1,1,', ',2,1,1,'],
    ]) {
      expect(() =>
        decodePair(first, Buffer.from(second.toString().replace(from, to)), sessions),
      ).toThrow(CohortIssue)
    }
  })
})
