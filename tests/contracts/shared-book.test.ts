import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import source from '../../docs/evidence/p2/shared-input.json'
import saved from '../../docs/evidence/p2/shared-checks.json'
import { capitals, modes, waits } from '../../apps/desktop/renderer/pilot/cohortLedger'
import { orderEffects, sharedBook, type PoolConfig } from '../../apps/desktop/renderer/pilot/sharedBook'

const digest = (v: unknown) =>
  createHash('sha256')
    .update(
      JSON.stringify(v, (_k, value) =>
        value && typeof value === 'object' && !Array.isArray(value)
          ? Object.fromEntries(
              Object.keys(value)
                .sort()
                .map(k => [k, value[k]]),
            )
          : value,
      ),
    )
    .digest('hex')
const options: PoolConfig[] = []
for (const capital of capitals)
  for (const wait of waits)
    for (const channel of modes)
      if (wait || channel === 'both')
        for (const first of ['A1', 'B1'] as const) options.push({ capital, wait, channel, first })

it('uses the same anonymous inputs and compares every time, receipt and tie order', () => {
  expect(digest(source)).toBe(saved.inputs)
  expect(options.length).toBe(104)
  expect(saved.cases.length).toBe(52)
  expect(saved.changed).toBe(8)
})
it.each(options)('$capital / $channel + $wait m / $first first', config => {
  const { capital, wait, channel, first } = config
  const pair = saved.cases.find(p => p.capital === capital && p.minutes === wait && p.via === channel)!
  const row = pair.paths[first === 'A1' ? 0 : 1]
  const trace = sharedBook(config)
  expect(trace.rows.length).toBe(row.total)
  expect(trace.profit).toBe(row.profit)
  const drift = source.initial.reduce(
    (n, w, i) => n + ((capital * w) / 1000) * (source.close[i] - 1000),
    0,
  )
  expect(orderEffects(trace).reduce((n, f) => n + f, drift)).toBe(trace.profit)
  expect(trace.fees).toBe(row.fee)
  expect(trace.orders.reduce((n, o) => n + o.pending, 0)).toBe(row.pending)
  expect(trace.orders.filter(o => o.outcome === 'cash')).toHaveLength(row.cash)
  expect(trace.orders.filter(o => o.outcome === 'shares')).toHaveLength(row.shares)
  expect(trace.orders.filter(o => o.filled)).toHaveLength(row.filled)
  expect(digest(trace)).toBe(row.trace)
})
it('cannot reuse volume after a duplicate or release money on a request', () => {
  const before = sharedBook({ capital: 200000, wait: 1, channel: 'both', first: 'A1' })
  const cancel = before.rows.filter(r => r.kind === 'cancel')
  expect(cancel.map(r => r.money[1])).toEqual([2754414, 2754414])
  const repeats = before.rows.filter(r => r.key === '11')
  expect(repeats[0].trades).toEqual([['C2', 500, 997, 754]])
  expect(repeats[1].trades).toEqual([])
  expect(repeats[0].stocks).toEqual(repeats[1].stocks)
  expect(before.nextDay[0]).toBe(1000)
  expect(before.extra).toBe(false)
  expect(() => sharedBook({ capital: 200000, wait: 0, channel: 'email', first: 'A1' })).toThrow()
})
