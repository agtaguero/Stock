import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import {
  histories,
  modes,
  retry,
  type History,
  type Mode,
} from '../../apps/desktop/renderer/pilot/backgroundRetry'

type Matrix = { version: string; cases: [History, Mode, number, number][]; outcomes: unknown[] }
const trial: Matrix = JSON.parse(readFileSync('docs/evidence/p2/mail-retry.json', 'utf8'))

it('checks every registered note, retry and receipt against the independent local queue', () => {
  expect(trial.version).toBe('B-RETRY/1')
  const seen = new Set<string>()
  let skipped = 0,
    eligible = 0,
    late = 0
  for (const [history, mode, when, index] of trial.cases) {
    const row = retry(history, mode, when)
    seen.add([history, mode, when].join('/'))
    const windows = (['phone', 'email', 'both'] as const).map(k =>
      row.candidates(k).map(x => [x.start, x.at, x.price, x.label]),
    )
    expect([
      1,
      row.count,
      row.sent ? when : null,
      row.delivered,
      row.known,
      row.usable,
      windows,
    ]).toEqual(trial.outcomes[index])
    if (!row.sent) skipped++
    else if (row.usable) eligible++
    else late++
  }
  expect([seen.size, skipped, eligible, late]).toEqual([1098, 1035, 51, 12])
  expect(histories.length * modes.length).toBe(70)
})

it('checks every second of the order, including first fill before the merged notice', () => {
  const at = (t: number) => retry('once', 'closed', t)
  for (let t = 3; t <= 963; t++) {
    const r = at(t)
    expect(r.sent).toBe(t >= 8 && t < 960)
    expect(r.usable).toBe(t >= 8 && t < 956)
    expect(r.candidates('both')).toEqual(r.candidates('phone'))
    if (t >= 8) expect(retry('twice', 'renew', t).sent).toBe(t >= 38 && t < 960)
    if (t >= 38) expect(retry('limit', 'closed', t).sent).toBe(false)
  }
  for (const [t, atSecond, price] of [
    [10, 75, 2045],
    [11, 311, 2036],
    [246, 311, 2036],
    [247, 911, 2048],
    [847, null, null],
  ] as const) {
    expect(at(t).candidates('email')[0]).toMatchObject({ start: t + 64, at: atSecond, price })
  }
  expect(at(955).known).toBe(960)
  expect(at(956).candidates('email')[0].start).toBeNull()
  expect(at(959).sent).toBe(true)
})

it('does not reconstruct an impossible rejection or accept an unregistered input', () => {
  for (const t of [NaN, 2, 963.1, 964, 5.5]) expect(() => retry('once', 'closed', t)).toThrow()
  expect(() => retry('twice', 'expiry', 8)).toThrow()
  expect(() => retry('limit', 'expiry', 38)).toThrow()
  expect(() => retry('unknown' as History, 'no' as Mode, 7)).toThrow()
  expect(() => retry('only' as History, 'closed', 9)).toThrow()
})
