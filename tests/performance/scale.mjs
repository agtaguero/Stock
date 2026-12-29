// Compare repeated price-axis changes with reduced motion and static view.
// No renderer contents, stacks or paths are exported, only timings.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { expect } from '@playwright/test'
import { at, demo, launch, resize } from '../e2e/fixture.ts'

const rounds = Number(process.argv[2] ?? 10)
assert.ok(Number.isInteger(rounds) && rounds >= 1 && rounds <= 50)
const dir = resolve('tmp')
await mkdir(dir, { recursive: true })
const root = await mkdtemp(join(dir, 'scale-'))
const { page, app, close } = await launch(root)
const log = row => console.log(JSON.stringify(row))
const ms = number => Math.round(number * 100) / 100
const chart = page.locator('.financial-chart')
const baseline = () =>
  chart.evaluate(
    el =>
      el.querySelector('.chart-body').getBoundingClientRect().top +
      parseFloat(getComputedStyle(el).getPropertyValue('--water-y')),
  )
const settle = () =>
  page.evaluate(
    () =>
      new Promise(resolve => {
        const start = performance.now()
        const next = now => (now - start >= 320 ? resolve() : requestAnimationFrame(next))
        requestAnimationFrame(next)
      }),
  )
async function select(i) {
  const id = i % 2 ? 'DEMO01' : 'DEMO13'
  await page.getByTestId('watch-' + id).click()
  await at(page, id, '11:20:08')
  await expect(chart).toHaveAttribute('aria-label', i % 2 ? /尺度 ±3%/ : /尺度 ±10%/)
}
try {
  await demo(page)
  await resize(app, page, 1440, 900)
  await page.locator('#time-display').click()
  await page.getByLabel('回看时间').fill('11:20:08')
  await page.getByRole('button', { name: '开始回看' }).click()
  await at(page, 'DEMO01', '11:20:08')
  await page.getByRole('radio', { name: '盘口', exact: true }).click()
  await settle()
  for (const i of [0, 1]) {
    await select(i)
    await settle()
  }
  const y = await baseline()
  const renderer = () =>
    app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getOSProcessId())
  const pid = await renderer()
  assert.ok(Number.isSafeInteger(pid) && pid > 1)
  // schedstat fields for this renderer thread only, not GPU or its worker threads.
  function thread() {
    const [run, queued] = readFileSync('/proc/' + pid + '/schedstat', 'utf8')
      .split(' ')
      .map(Number)
    assert.ok(Number.isFinite(run) && Number.isFinite(queued))
    return [run / 1e6, queued / 1e6]
  }
  const support = await page.evaluate(() => {
    const r = { frames: [], tasks: [], slow: [], watch: [], active: false }
    const add = (type, save) => {
      const observer = new PerformanceObserver(list => list.getEntries().forEach(save))
      observer.observe({ type })
      r.watch.push([observer, save])
    }
    add('longtask', e => r.tasks.push([e.startTime, e.duration]))
    add('long-animation-frame', e =>
      r.slow.push([
        e.startTime,
        e.duration,
        e.blockingDuration,
        e.renderStart > 0 ? e.startTime + e.duration - e.renderStart : 0,
        e.scripts.reduce((sum, script) => sum + script.duration, 0),
        e.scripts.reduce((sum, script) => sum + script.forcedStyleAndLayoutDuration, 0),
      ]),
    )
    r.start = () =>
      new Promise(resolve => {
        r.frames = []
        r.tasks = []
        r.slow = []
        r.active = true
        const paint = now => {
          if (!r.active) return
          if (!r.frames.length) resolve()
          r.frames.push(now)
          requestAnimationFrame(paint)
        }
        requestAnimationFrame(paint)
      })
    r.finish = () => {
      r.active = false
      for (const [observer, save] of r.watch) observer.takeRecords().forEach(save)
      const first = r.frames[0],
        last = r.frames.at(-1)
      const round = n => Math.round(n * 100) / 100
      const during = rows =>
        rows
          .filter(([start]) => start >= first && start < last)
          .map(([start, ...times]) => [start - first, ...times].map(round))
      return {
        elapsed_ms: round(last - first),
        intervals_ms: r.frames.slice(1).map((t, i) => round(t - r.frames[i])),
        tasks_ms: during(r.tasks),
        slow_ms: during(r.slow),
      }
    }
    window.stockTestMeter = r
    return ['longtask', 'long-animation-frame'].every(t =>
      PerformanceObserver.supportedEntryTypes.includes(t),
    )
  })
  assert.ok(support)
  const modes = ['regular', 'reduced', 'static']
  for (let round = 0; round < rounds; round++) {
    for (let i = 0; i < modes.length; i++) {
      const mode = modes[(round + i) % modes.length]
      const reduce = mode === 'reduced'
      await page.emulateMedia({ reducedMotion: reduce ? 'reduce' : 'no-preference' })
      await settle()
      assert.equal(
        await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches),
        reduce,
      )
      assert.equal(await renderer(), pid)
      const [t, q] = thread()
      await page.evaluate(() => window.stockTestMeter.start())
      for (let k = 0; k < 10; k++) {
        if (mode !== 'static') await select(k)
        await settle()
        assert.ok(Math.abs((await baseline()) - y) <= 1)
      }
      const timing = await page.evaluate(() => window.stockTestMeter.finish())
      const [end, queue] = thread()
      assert.equal(await renderer(), pid)
      assert.ok(end >= t && queue >= q && timing.intervals_ms.length > 0)
      await at(page, 'DEMO01', '11:20:08')
      log({
        name: 'scale',
        mode,
        round,
        renderer_main_ms: ms(end - t),
        queued_ms: ms(queue - q),
        ...timing,
      })
    }
  }
} finally {
  await close()
  await rm(root, { recursive: true, force: true })
}
log({ name: 'end', rounds, iterations: 10 })
