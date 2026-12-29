import { launch, resize, at, demo, moment, screen } from '../e2e/fixture.ts'
import { expect } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
const v = process.argv[2]
const review = process.argv[3] === '--review'
assert(process.argv.length === (review ? 4 : 3))
if (review) assert(v === 'p0' || v === 'p17')
assert(['p0', 'p14', 'p15', 'p16', 'p17'].includes(v))
assert(
  process.env.GUANCHAO_APP && process.env.GUANCHAO_SHOTS,
  'Specify an installed application and a fresh capture folder',
)
const root = await mkdtemp('/tmp/stock-pair-')
const { app, page, close } = await launch(root)
const button = name => page.getByRole('button', { name, exact: true })
const radio = name => page.getByRole('radio', { name, exact: true })
const key = async name => {
  await page.keyboard.press(name)
  await delay(160)
}
const save = async (name, needle) => {
  if (needle) await expect(page.locator('body')).toContainText(needle)
  await page.mouse.move(0, 0)
  await delay(430)
  await expect(page.locator('.toast.shown')).toHaveCount(0, { timeout: 6000 })
  const props = await page
    .locator('.desktop')
    .evaluate(n => [n.dataset.at, n.dataset.symbol, n.dataset.workspace])
  console.log(v, name, ...props)
  await screen(page, v + '-' + name)
}
try {
  await expect(button('体验演示')).toBeVisible()
  await resize(app, page, 1440, 900)
  const state = await page.evaluate(() => window.guanchao.status())
  assert.equal(state.version, v === 'p0' ? '1.0.0-alpha.1' : '1.0.0-alpha.1.p1.' + v.slice(2))
  await save('empty')
  await key('Control+2')
  await save('empty-team')
  await key('Control+1')
  await demo(page)
  await save(review ? 'intraday' : 'market', '35.58')
  await radio('日 K').click()
  await save(review ? 'intraday-k' : 'candles')
  await radio('分时').click()
  await page.locator('#compare').click()
  await page.getByText('四股演示 · 14:32:00', { exact: true }).click()
  await at(page, 'DEMO01', '14:32:00')
  await save('comparison')
  await key('Escape')
  await at(page, 'DEMO01', '14:32:08')
  await moment(page, '收盘后 17:20')
  await at(page, 'DEMO01', '17:20:00')
  if (review) {
    await save('market')
    await radio('日 K').click()
    await save('candles')
    await radio('分时').click()
    await at(page, 'DEMO01', '17:20:00')
  }
  await key('w')
  await save('why', '4.2%')
  await key('Control+k')
  await page.getByRole('combobox').fill('放量')
  await save('search')
  await key('Escape')
  for (const [num, name] of [
    [2, 'teams'],
    [3, 'experiments'],
    [4, 'account'],
  ]) {
    await key('Control+' + num)
    await save(name)
  }
  await key('Control+1')
  await page.locator('#time-display').click()
  await page.getByLabel('回看时间').fill('10:33:01')
  await button('开始回看').click()
  await at(page, 'DEMO01', '10:33:01')
  await save('replay')
  await key('Control+2')
  await save('early-team')
  await key('Control+1')
  await button('回到现在').click()
  await at(page, 'DEMO01', '17:20:00')
  await key('Control+,')
  await radio('深色').click()
  await radio('130%').click()
  await key('Escape')
  await resize(app, page, 426, 750)
  await key('Control+3')
  await save('narrow')
  if (review) {
    await resize(app, page, 900, 860)
    if (v === 'p17') {
      await radio('样本').click()
      await page.locator('#trial-L081').click()
      const summary = page.locator('.sample-selection')
      await expect(summary).toContainText('L081')
      await expect(summary).toContainText('12-09')
      await save('picked')
      await radio('时间待核 2').click()
      await expect(summary).toContainText('已隔离')
      await expect(summary).toContainText('L081')
      await expect(page.locator('#trial-L081')).toHaveAttribute('aria-selected', 'true')
      await expect(page.locator('.sample-dot.picked')).toHaveAttribute('data-sample', 'L081')
    }
    await save('filtered')
  }
} finally {
  await close()
  await rm(root, { recursive: true, force: true })
}
