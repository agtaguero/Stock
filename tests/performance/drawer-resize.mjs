// Capture the narrow viewport before and after the responsive layout has committed.
// Run on a 1x private screen, using a new profile and the default font size.
import { launch, demo, resize } from '../e2e/fixture.ts'
import { expect } from '@playwright/test'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

await mkdir(resolve('tmp'), { recursive: true })
const root = await mkdtemp(resolve('tmp', 'probe-narrow-'))
const { app, page, close } = await launch(root)
const desktop = page.locator('.desktop')
const state = () =>
  page.evaluate(() => ({
    w: innerWidth,
    h: innerHeight,
    right: document.querySelector('.desktop').dataset.right,
    width: document.querySelector('.financial-chart').getBoundingClientRect().width,
  }))
try {
  await demo(page)
  await page.evaluate(() => {
    window.study = []
    window.addEventListener(
      'resize',
      () => {
        if (innerWidth === 1180)
          window.study.push({
            right: document.querySelector('.desktop').dataset.right,
            width: document.querySelector('.financial-chart').getBoundingClientRect().width,
          })
      },
      { capture: true },
    )
  })
  for (let i = 1; i <= 50; ++i) {
    await resize(app, page, 1440, 900)
    await expect(desktop).toHaveAttribute('data-right', 'true')
    await expect(page.locator('.inspector:not(.drawer)')).toBeVisible()
    await page.evaluate(() => {
      window.study.length = 0
    })
    await resize(app, page, 1180, 757)
    const immediate = await state()
    await expect(desktop).toHaveAttribute('data-right', 'false')
    await expect(page.locator('.inspector')).toHaveCount(0)
    const settled = await state()
    await page.keyboard.press('w')
    await expect(page.locator('.inspector.drawer')).toBeVisible()
    await page.evaluate(async () => {
      await Promise.all(
        document
          .querySelector('.inspector.drawer')
          .getAnimations()
          .map(a => a.finished),
      )
    })
    const opened = await state()
    await page.keyboard.press('Escape')
    await expect(page.locator('.inspector')).toHaveCount(0)
    const closed = await state()
    const event = await page.evaluate(() => window.study[0])
    assert.ok(event, 'missing resize event for the current trial')
    console.log(JSON.stringify({ i, event, immediate, settled, opened, closed }))
    assert.deepEqual(settled, { w: 1180, h: 757, right: 'false', width: 916 })
    assert.deepEqual(settled, opened)
    assert.deepEqual(settled, closed)
  }
} finally {
  await close()
  await rm(root, { recursive: true, force: true })
}
