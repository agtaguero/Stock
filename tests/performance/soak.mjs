// Node 24 + Linux. Output is JSON Lines with counters only. Real time, no fake clock.
import { expect } from '@playwright/test'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { launch, at, demo, moment } from '../e2e/fixture.ts'
import { resources, restartChild } from './linux.mjs'

const duration = Number(process.argv[2] || 28800)
const cadence = Number(process.argv[3] || 60)
assert.ok(Number.isInteger(duration) && duration >= 10 && duration <= 86400)
assert.ok(Number.isInteger(cadence) && cadence >= 5 && cadence <= 300)
const temp = resolve('tmp')
await mkdir(temp, { recursive: true })
const root = await mkdtemp(join(temp, 'soak-'))
const session = await launch(root)
const { app, page, close } = session
const start = performance.now()
const elapsed = () => Math.round(performance.now() - start)
const status = () => page.evaluate(() => window.guanchao.status())
const first = await status()
let cycle = 0,
  restarts = 0,
  secondary = 0,
  ticks = 0
const stamp = () => page.locator('.desktop').getAttribute('data-at')
const advance = async from =>
  page.waitForFunction(
    value =>
      document.querySelector('.desktop')?.dataset.at > value && !document.querySelector('.status-strip'),
    from,
    { timeout: 18000 },
  )

async function sample(phase) {
  const state = await status()
  const windows = app.windows().length
  assert.equal(state.database, first.database)
  assert.ok(!state.ai && !state.trading && !state.busy)
  assert.equal(state.subscriptions, phase === 'playing' ? 1 : 0)
  assert.equal(windows, phase === 'multiple' ? 2 : 1)
  const record = {
    phase,
    ms: elapsed(),
    cycle,
    restarts,
    secondary,
    ticks,
    windows,
    ...resources(app),
    subscriptions: state.subscriptions,
    workerBusy: state.busy,
  }
  console.log(JSON.stringify(record))
}
try {
  await demo(page)
  await sample('start')
  while (elapsed() < duration * 1000) {
    const began = elapsed()
    cycle++
    await page.getByTestId('watch-DEMO04').click()
    await at(page, 'DEMO04', '14:32:08')
    await page.getByTestId('watch-DEMO01').click()
    await at(page, 'DEMO01', '14:32:08')
    await page.getByRole('button', { name: '播放演示', exact: true }).click()
    await advance('14:32:08')
    await sample('playing')
    if ((cycle - 1) % 20 === 0) {
      const instance = (await status()).instance
      const before = await stamp()
      restartChild(session)
      await expect
        .poll(
          async () => {
            try {
              const s = await status()
              return s.instance !== instance && s.subscriptions === 1
            } catch {
              return false
            }
          },
          { timeout: 25000, intervals: [500, 1000] },
        )
        .toBe(true)
      await advance(before)
      restarts++
    } else {
      await advance(await stamp())
    }
    // Keep the stream busy for roughly half the sampling interval and leave
    // time to compare steady single-window idle counters at the same phase.
    const activeSeconds = Math.min(30, Math.max(2, Math.floor(cadence / 2)))
    await page.waitForFunction(
      seconds => {
        const at = document.querySelector('.desktop')?.dataset.at
        return at && at.startsWith('14:32:') && Number(at.slice(-2)) >= 8 + seconds
      },
      activeSeconds,
      { timeout: activeSeconds * 2000 + 9000 },
    )
    await page.getByRole('button', { name: '暂停演示', exact: true }).click()
    await expect.poll(async () => (await status()).subscriptions).toBe(0)
    const now = await stamp()
    assert.match(now, /^14:32:\d{2}$/)
    ticks += Number(now.slice(-2)) - 8
    let child
    if ((cycle - 1) % 5 === 0) {
      await page.locator('#multi-screen').click()
      const opened = app.waitForEvent('window')
      await page.getByRole('button', { name: /新开副窗.*跟随主窗/ }).click()
      child = await opened
      await at(child, 'DEMO01', now)
      secondary++
      await sample('multiple')
    }
    for (const [clock, visible] of [
      ['10:33:01', '提醒刚到'],
      ['10:32:59', '5,598'],
    ]) {
      await moment(page, clock)
      await at(page, 'DEMO01', clock)
      await expect(page.getByTestId('why-panel')).toContainText(visible)
      if (child) await at(child, 'DEMO01', clock)
    }
    await page.getByRole('button', { name: '回到现在', exact: true }).click()
    await at(page, 'DEMO01', now)
    if (child) {
      await at(child, 'DEMO01', now)
      await child.close()
      await expect.poll(() => app.windows().length).toBe(1)
    }
    await moment(page, '盘中 14:32:08')
    await at(page, 'DEMO01', '14:32:08')
    const next = Math.min(began + cadence * 1000, duration * 1000)
    await delay(Math.max(0, next - elapsed()))
    await sample('idle')
  }
  await sample('end')
} finally {
  await close()
  await rm(root, { recursive: true, force: true })
}
console.log(JSON.stringify({ phase: 'closed', ms: elapsed(), cycle, restarts, secondary, ticks }))
