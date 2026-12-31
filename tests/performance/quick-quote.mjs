// The installed program and renderer are identical. Only the time of the click differs.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { launch } from '../e2e/fixture.ts'

const pairs = 24
assert.equal(process.env.GUANCHAO_APP, '/opt/guanchao-stock-p1/guanchao-stock-p1')
assert.notEqual(process.env.GUANCHAO_TEST_CONTAINER, '1')
assert.match(process.env.GITHUB_SHA, /^[a-f0-9]{40}$/)
const tmp = await mkdtemp(join(tmpdir(), 'stock-opening-'))
const now = () => Math.round(performance.now() * 1000)
const emit = row => console.log(JSON.stringify(row))
async function measure(pair, arm) {
  const begin = now()
  const { app, page, close } = await launch(join(tmp, arm))
  const loaded = now()
  try {
    // The only online transport is replaced inside this test. No query is submitted.
    await app.evaluate(({ session }) => {
      Reflect.set(globalThis, 'quickCalls', 0)
      session.fromPartition('guanchao-quotes', { cache: false }).fetch = async () => {
        Reflect.set(globalThis, 'quickCalls', 1)
        throw new Error('Unexpected request')
      }
    })
    const ready = page
      .waitForFunction(
        () => document.querySelector('.empty-copy h1')?.textContent === '从第一只自选股开始',
        undefined,
        { timeout: 15000 },
      )
      .then(() => now())
    if (arm === 'a') await ready
    const entry = page.getByRole('button', { name: /查看真实行情/ })
    await entry.click()
    const clicked = now()
    const dialog = page.getByRole('dialog', { name: '沪深真实行情' })
    const field = dialog.getByLabel('沪深股票代码')
    await expect(field).toHaveValue('')
    await field.fill('600667')
    await expect(dialog.getByRole('button', { name: '查询行情', exact: true })).toBeEnabled()
    const usable = now()
    const welcome = await ready
    await expect(field).toHaveValue('600667')
    await expect(field).toBeFocused()
    await expect(dialog.getByTestId('online-price')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(entry).toBeVisible()
    assert.equal(await app.evaluate(() => Reflect.get(globalThis, 'quickCalls')), 0)
    const health = await page.evaluate(() => window.guanchao.status())
    assert.ok(!health.trading && !health.ai && !health.busy && health.subscriptions === 0)
    return {
      kind: pair ? 'launch' : 'init',
      pair,
      arm,
      load: loaded - begin,
      click: clicked - begin,
      input: usable - begin,
      welcome: welcome - begin,
    }
  } finally {
    await close()
  }
}
try {
  emit({ kind: 'header', commit: process.env.GITHUB_SHA, pairs })
  for (let pair = 0; pair <= pairs; pair++) {
    const order = pair === 0 ? 'ab' : ['ab', 'ba', 'ba', 'ab'][(pair - 1) % 4]
    for (const arm of order) emit(await measure(pair, arm))
  }
  emit({ kind: 'end', pairs })
} finally {
  await rm(tmp, { recursive: true, force: true })
}
