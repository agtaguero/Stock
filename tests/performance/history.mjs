// A full renderer ⇄ preload ⇄ main ⇄ local server round trip, independent of the UI frame cache.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { launch } from '../e2e/fixture.ts'

const samples = Number(process.argv[2] || 100)
assert.ok(Number.isSafeInteger(samples) && samples > 0 && samples <= 1000)
const tmp = resolve('tmp')
await mkdir(tmp, { recursive: true })
const root = await mkdtemp(join(tmp, 'history-'))
const periods = ['1d', '5d', 'day', 'week', 'month']
const expected = {
  '1d': [213, '2026-12-29 09:30:00', '2026-12-29 14:32:00'],
  '5d': [1165, '2026-12-23 09:30:00', '2026-12-29 14:32:00'],
  day: [483, '2025-01-02 09:30:00', '2026-12-29 09:30:00'],
  week: [104, '2025-01-02 09:30:00', '2026-12-28 09:30:00'],
  month: [24, '2025-01-02 09:30:00', '2026-12-01 09:30:00'],
}
const log = row => console.log(JSON.stringify(row))
let run = 0,
  name = 'init'
try {
  for (run = 1; run <= samples; run++) {
    name = 'launch'
    const began = performance.now()
    const { page, close } = await launch(root)
    const loaded = performance.now()
    try {
      // The blank personal library has no selection and never requests a detail.
      // Use the ordinary 12 s page timeout. Keep both startup clocks visible,
      // including every result over 5 s, independently of the timed queries.
      await page.getByRole('button', { name: '体验演示' }).waitFor({ state: 'visible' })
      const ready = performance.now()
      const state = await page.evaluate(() => window.guanchao.status())
      assert.ok(!state.trading && !state.ai && !state.busy && state.subscriptions === 0)
      log({ name, run, status: 'ok', ms: ready - began, visible_ms: ready - loaded })
      // Rotate which period is read first to distribute process warm-up costs.
      for (let i = 0; i < periods.length; i++) {
        const period = periods[(run - 1 + i) % periods.length]
        for (const attempt of ['first', 'repeat']) {
          name = attempt + '.' + period
          const out = await page.evaluate(async period => {
            const start = performance.now()
            const d = await window.guanchao.detail('DEMO01', '14:32:08', period)
            const ms = Math.round((performance.now() - start) * 100) / 100
            const bars = d.bars
            const last = bars.at(-1)
            return {
              ms,
              n: bars.length,
              begin: bars[0].time,
              end: last.time,
              valid:
                d.quote.symbol === 'DEMO01' &&
                d.quote.time === '14:32:08' &&
                last.close === 35.58 &&
                !last.complete &&
                d.volume === 22231600 &&
                bars.every(
                  (b, j) => (!j || bars[j - 1].time < b.time) && b.low <= b.close && b.high >= b.close,
                ),
            }
          }, period)
          assert.deepEqual([out.n, out.begin, out.end], expected[period])
          assert.ok(out.valid && out.ms >= 0)
          log({ name, run, index: i, status: 'ok', ms: out.ms, n: out.n })
        }
      }
      name = 'close'
    } finally {
      await close()
    }
  }
} catch (error) {
  log({ name, run, status: error?.name === 'TimeoutError' ? 'timeout' : 'failure' })
  throw error
} finally {
  await rm(root, { recursive: true, force: true })
}
log({ name: 'end', samples, timed_launch: true })
