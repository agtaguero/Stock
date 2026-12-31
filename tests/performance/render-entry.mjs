// Per-runner profiles are separate. Display startup and delayed first interactions both count.
import { strict as assert } from 'node:assert'
import { copyFile, readdir, readFile, stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { expect } from '@playwright/test'
import { launch } from '../e2e/fixture.ts'

const root = process.argv[2]
const pairs = 24
const emit = row => console.log(JSON.stringify(row))
const now = () => Math.round(performance.now() * 1000)
assert.ok(isAbsolute(root))
assert.equal(process.env.GUANCHAO_TEST_CONTAINER, undefined)
assert.match(process.env.GITHUB_SHA, /^[a-f0-9]{40}$/)
process.env.GUANCHAO_APP = join(root, 'runtime/guanchao-stock-p1')

async function sizes(arm) {
  const dir = join(root, arm === 'a' ? 'plain/renderer' : 'min')
  const html = await readFile(join(dir, 'index.html'), 'utf8')
  const path = html.match(/<script[^>]* src="\.\/(assets\/index-[\w-]+\.js)"/)?.[1]
  assert.ok(path)
  const entry = (await stat(join(dir, path))).size
  let scripts = 0
  let styles = 0
  for (const name of await readdir(join(dir, 'assets'))) {
    const size = (await stat(join(dir, 'assets', name))).size
    if (name.endsWith('.js')) scripts += size
    if (name.endsWith('.css')) styles += size
  }
  return { entry, scripts, styles, asar: (await stat(join(root, arm + '.asar'))).size }
}

async function measure(pair, arm) {
  await copyFile(join(root, arm + '.asar'), join(root, 'runtime/resources/app.asar'))
  const start = now()
  const { app, page, close } = await launch(join(root, 'profile-' + arm))
  const load = now()
  try {
    await page.getByText('从第一只自选股开始').waitFor({ state: 'visible' })
    const welcome = now()
    await page.keyboard.press('Control+k')
    await page.getByRole('combobox').fill('澄远')
    await expect(page.locator('#search-row-0')).toContainText('DEMO01')
    const search = now()
    await page.keyboard.press('Escape')
    const open = now()
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    await expect(panel.getByLabel('沪深股票代码')).toHaveValue('')
    const quote = now()
    const metrics = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0]
      const first = performance.getEntriesByName('first-contentful-paint')[0]
      return {
        dcl: Math.round(nav.domContentLoadedEventEnd * 1000),
        content: first ? Math.round(first.startTime * 1000) : null,
      }
    })
    assert.ok(await app.evaluate(({ app }) => app.isPackaged))
    const health = await page.evaluate(() => window.guanchao.status())
    assert.ok(!health.trading && !health.ai && !health.busy && health.subscriptions === 0)
    return {
      pair,
      arm,
      load: load - start,
      welcome: welcome - load,
      search: search - welcome,
      total: search - start,
      quote: quote - open,
      through: quote - start,
      ...metrics,
    }
  } finally {
    await close()
  }
}

const a = await sizes('a')
const b = await sizes('b')
assert.equal(b.styles, a.styles)
assert.ok(b.entry < a.entry && b.scripts < a.scripts)
emit({ kind: 'header', commit: process.env.GITHUB_SHA, pairs, a, b })
for (let pair = 0; pair <= pairs; pair++) {
  const order = pair === 0 ? 'ab' : ['ab', 'ba', 'ba', 'ab'][(pair - 1) % 4]
  for (const arm of order) {
    try {
      emit({ kind: pair === 0 ? 'init' : 'launch', ...(await measure(pair, arm)) })
    } catch (e) {
      emit({ kind: 'failed', pair, arm })
      throw e
    }
  }
}
emit({ kind: 'end', pairs })
