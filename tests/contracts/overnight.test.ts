import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import source from '../../docs/evidence/p2/shared-input.json'
import input from '../../docs/evidence/p2/overnight-input.json'
import saved from '../../docs/evidence/p2/overnight.json'
import {
  connections,
  grants,
  overnight,
  rollReceipt,
  routes,
  timeAt,
} from '../../apps/desktop/renderer/pilot/overnight'
import { capitals, modes, waits } from '../../apps/desktop/renderer/pilot/cohortLedger'
import { type PoolConfig } from '../../apps/desktop/renderer/pilot/sharedBook'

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

const matrix = connections.flatMap(link => grants.map(renewed => ({ link, renewed })))
it('starts from the same two tapes and the same four-stock journal', () => {
  expect(digest(source)).toBe(input.shared)
  expect(digest(input)).toBe(saved.inputs)
  expect(input.connects).toEqual(connections.map(link => [link, timeAt(link)]))
  expect(input.grants).toEqual(grants)
  expect(saved.groups).toHaveLength(104)
  expect(saved.wires).toHaveLength(56)
})
it.each(matrix)('$link / $renewed matches all local HTTP and SMTP journals', selection => {
  const { messages } = overnight(options[0])
  const data = messages.flatMap(m =>
    routes.flatMap(via => {
      const p = rollReceipt(m, via, selection)
      return p ? [[m.key, via, p.sent, p.delivered, p.known]] : []
    }),
  )
  const wire = saved.wires.find(w => w.link === selection.link && w.renewed === selection.renewed)!
  expect(data).toHaveLength(wire.sent)
  expect(data.filter(item => item[4] === null)).toHaveLength(wire.missing)
  expect(digest(data)).toBe(wire.trace)
})
it.each(options)('$capital / $channel + $wait m / $first compares all 56 two-day ledgers', config => {
  const { messages, path, source } = overnight(config)
  const row = saved.groups.find(
    r =>
      r.capital === config.capital &&
      r.via === config.channel &&
      r.minutes === config.wait &&
      r.tie === config.first,
  )!
  expect(digest(messages)).toBe(row.source)
  const records = matrix.map(path)
  expect(digest(records)).toBe(row.trace)
  expect(source.contribution).toBe(-907)
  expect(source.first.sellable).toBe(0)
  expect(source.overnight.at(-1)).toBe(400)
})
it('respects same-second cancellation and a new permission after the holiday', () => {
  const { path } = overnight({ capital: 200000, wait: 1, channel: 'both', first: 'A1' })
  const full = path({ link: 'open', renewed: 'both' })
  expect(full.contribution).toBe(-505)
  expect(full.second.filled).toBe(200)
  const before = path({ link: 'just', renewed: 'both' })
  expect(before.contribution).toBe(-901)
  expect(before.second.result).toBe('insufficient_sellable')
  expect(before.first.pending).toBe(100)
  expect(path({ link: 'exact', renewed: 'both' }).first.result).toBe('expired')
  expect(path({ link: 'changed', renewed: 'both' }).first.result).toBe('no_notice')
  expect(path({ link: 'open', renewed: 'none' }).second.result).toBe('no_notice')
  expect(path({ link: 'open', renewed: 'email' }).second.filled).toBe(100)
  expect(path({ link: 'late', renewed: 'phone' }).second.decision.at).toBe(361)
  expect(() => path({ link: 'bad' as never, renewed: 'both' })).toThrow()
  expect(() => path({ link: 'open', renewed: 'bad' as never })).toThrow()
})
