import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { it, expect } from 'vitest'
import {
  channelPaths,
  changes,
  type Single,
  type Delay,
} from '../../apps/desktop/renderer/pilot/channelPaths'
import { capitals, type Principal } from '../../apps/desktop/renderer/pilot/cohortLedger'
import { decodePair } from '../../apps/desktop/renderer/pilot/cohortInput'
import reference from '../../docs/evidence/p2/channel-paths.json'

const sessions = new Set(
  readFileSync('tests/performance/fixtures/cohort-sessions.txt', 'utf8').trim().split('\n'),
)
const digest = (input: Uint8Array | string) => createHash('sha256').update(input).digest('hex')
function sample(prefix: string) {
  const plans = readFileSync(prefix + '-plans.csv')
  const prints = readFileSync(prefix + '-prints.csv')
  return { hashes: [plans, prints].map(digest), cases: decodePair(plans, prints, sessions) }
}
const base = sample('docs/evidence/p2/cohort')
const flip = sample('tests/performance/fixtures/channel').cases
it('binds all 32 comparisons to the registered inputs', () => {
  expect(base.hashes).toEqual(reference.hashes)
  expect(reference.runs).toHaveLength(32)
  expect(new Set(reference.runs.map(r => [r.capital, r.wait, r.source].join('/'))).size).toBe(32)
})
for (const expected of reference.runs) {
  const { source, wait, capital, sha256, fees, final, groups } = expected
  it('compares every order, fee, step and balance at ' + [source, wait, capital].join('/'), () => {
    const review = channelPaths(base.cases, capital as Principal, source as Single)[wait as Delay]
    expect(review.rows).toHaveLength(20)
    expect(digest(JSON.stringify(review.rows))).toBe(sha256)
    expect({ fees: review.fees, final: review.final, groups: review.groups }).toEqual({
      fees,
      final,
      groups,
    })
  })
}
it('does not carry either one-day fork into the next sell or hide opposite changes', () => {
  for (const capital of capitals) {
    const result = channelPaths(flip, capital, 'email')[1]
    expect(result.groups.all).toMatchObject({
      counts: [2, 3, 1, 2],
      gained: 1,
      lost: 1,
      depends: 0,
      todayFirst: [1, -1],
      historyFirst: [-1, 1],
    })
    expect(result.rows[1].map(x => x.filled)).toEqual([0, 100, 0, 100])
    expect(result.rows[2].map(x => x.filled)).toEqual([100, 100, null, null])
    expect(changes(result.rows[2])).toMatchObject({ lost: true, gained: false })
  }
})
it('prevents a missing original order, missing mark or delayed receipt from becoming a fill', () => {
  const result = channelPaths(flip.slice(1), 100_000, 'email')[1]
  expect(result.groups.all.noOrder).toBe(2)
  expect(result.groups.buy.plans).toBe(0)
  expect(result.rows.flat().every(r => r.status === 'no_source_order' && r.start === null)).toBe(true)
  const late = { ...flip[0], close: null, phone: { delivered: 10, known: 1500 } }
  const partial = channelPaths([late], 100_000, 'phone')[1]
  expect(partial.rows[0].map(x => x.start)).toEqual([null, 100, null, 100])
  expect(partial.final).toEqual([10000000, null])
})
it('exposes a dependence on the opening wallet, and fee changes even at equal coverage', () => {
  const mail = channelPaths(base.cases, 200_000, 'email')[1]
  expect(changes(mail.rows[3])).toMatchObject({
    depends: true,
    todayFirst: [0, 1],
    historyFirst: [0, 1],
  })
  const phone = channelPaths(base.cases, 200_000, 'phone')[1]
  expect(phone.groups.all.counts).toEqual([10, 10, 10, 10])
  expect(phone.fees).toEqual([12694, 12695])
  expect(phone.final).toEqual([20296606, 20298205])
})
it('rejects unsupported selections without changing the inputs', () => {
  const snapshot = JSON.stringify(base.cases)
  expect(() => channelPaths(base.cases, 200_000, 'both' as Single)).toThrow()
  expect(() => channelPaths([], 200_000, 'phone')).toThrow()
  expect(() => channelPaths(base.cases, 5000 as Principal, 'phone')).toThrow()
  channelPaths(base.cases, 200_000, 'phone')
  expect(JSON.stringify(base.cases)).toBe(snapshot)
})
