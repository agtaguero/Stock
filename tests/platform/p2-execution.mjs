// Exercise the generated local page with the browser offline. No HTTP server.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from '@playwright/test'

const pageFile = 'docs/evidence/p2/execution.html'
const html = await readFile(pageFile, 'utf8')
const data = JSON.parse(await readFile('docs/evidence/p2/execution.json', 'utf8'))
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
assert.equal(scripts.length, 1)
assert.ok(!html.includes('__EXERCISE__'))
assert.ok(
  html.includes(
    "script-src 'sha256-" + createHash('sha256').update(scripts[0][1]).digest('base64') + "'",
  ),
)
for (const directive of ['default-src', 'connect-src', 'img-src', 'form-action', 'base-uri'])
  assert.ok(html.includes(directive + " 'none'"))
const shots = process.env.GUANCHAO_SHOTS
if (shots) await mkdir(shots, { recursive: true })
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROMIUM_BIN,
  args: ['--disable-gpu', '--disable-background-networking'],
})
let total = 0
const errors = []
try {
  const page = await browser.newPage({ offline: true, hasTouch: true, locale: 'zh-CN' })
  await page.route('**/*', route => {
    errors.push('network')
    return route.abort()
  })
  page.on('console', e => {
    if (e.type() === 'error') errors.push(e.text())
  })
  page.on('pageerror', e => errors.push(e.message))
  await page.setContent(html)
  const choices = page.locator('#choices button')
  assert.equal(await choices.count(), 5)
  await page.keyboard.press('Tab')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'capital')
  await page.keyboard.press('Tab')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'channel')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Space')
  assert.equal(await choices.nth(0).getAttribute('aria-pressed'), 'true')
  for (const [width, color] of [
    [320, 'light'],
    [390, 'dark'],
    [768, 'dark'],
    [1366, 'light'],
  ]) {
    await page.setViewportSize({ width, height: 850 })
    await page.emulateMedia({ colorScheme: color })
    for (const run of data.runs) {
      await page.locator('#capital').selectOption(String(run.capital))
      await page.locator('#channel').selectOption(run.channel)
      for (let i = 0; i < 5; i++) {
        const row = run.rows[i]
        await choices.nth(i).tap()
        assert.equal(await choices.nth(i).getAttribute('aria-pressed'), 'true')
        assert.equal(await page.locator('#choices [aria-pressed=true]').count(), 1)
        assert.ok((await page.locator('#detail').textContent()).startsWith(row.label))
        for (const key of ['buy', 'sell']) {
          const report = row[key],
            section = page.locator('#' + key)
          const text = await section.textContent()
          if (report) {
            assert.ok(text.includes('成交 ' + report.filled + ' 股，撤销 ' + report.cancelled + ' 股'))
            assert.equal(text.includes('净资产待核'), report.navFen === null)
            assert.equal(await section.locator('li').count(), report.steps.length)
          } else {
            assert.ok(text.includes('没有生成'))
            assert.equal(await section.locator('li').count(), 0)
          }
        }
        if (shots && run.capital === 200000 && run.channel === 'both' && i === 1)
          await page.screenshot({ path: join(shots, 'p2-execution-' + width + '.png'), fullPage: true })
        await page.locator('details').evaluateAll(items =>
          items.forEach(el => {
            el.open = true
          }),
        )
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
        assert.ok(!(await page.locator('main').innerText()).match(/undefined|NaN|Infinity|\bnull\b/))
        await page.locator('details').evaluateAll(items =>
          items.forEach(el => {
            el.open = false
          }),
        )
        total++
      }
    }
  }
  await page.emulateMedia({ forcedColors: 'active' })
  await choices.nth(3).press('Enter')
  assert.equal(await choices.nth(3).getAttribute('aria-pressed'), 'true')
  assert.ok((await page.locator('#reference').textContent()).includes('100,427.76'))
  assert.equal(total, 240)
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ layouts: total, requestsAndErrors: errors.length }))
} finally {
  await browser.close()
}
