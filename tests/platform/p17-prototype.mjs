// Render only the checked-in 4.1.1 artefact. Use its visible walkthrough and keyboard
// shortcuts, without patching scripts, clocks, sample values or prototype state.
import { readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chromium } from '@playwright/test'

const target = process.env.GUANCHAO_SHOTS
assert(target, 'Set GUANCHAO_SHOTS to a fresh output directory.')
await mkdir(target)
const html = await readFile('docs/design/1.0.0/source/prototype-4.1.1.html')
assert.equal(
  createHash('sha256').update(html).digest('hex'),
  '4ee5ff78c325fe5abfbebd7a3c8238515effe12154df312128595130e65e4196',
)
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_BIN,
  headless: true,
  args: ['--disable-gpu', '--disable-background-networking'],
})
const context = await browser.newContext({
  offline: true,
  locale: 'zh-CN',
  viewport: { width: 1920, height: 1080 },
  deviceScaleFactor: 1,
  timezoneId: 'Asia/Shanghai',
})
const page = await context.newPage()
const errors = []
page.on('pageerror', e => errors.push(e.message))
page.on('console', m => {
  if (m.type() === 'error') errors.push(m.text().slice(0, 113))
})
page.on('request', req => {
  if (!req.url().startsWith('data:')) errors.push('external request')
})
const win = page.locator('#win')
const key = async k => {
  await page.keyboard.press(k)
  await page.waitForTimeout(220)
}
const step = async (path, pos) => {
  await page
    .locator('#path button')
    .nth(path - 1)
    .click()
  await page
    .locator('#steps button')
    .nth(pos - 1)
    .click()
  await page.waitForTimeout(440)
}
try {
  await page.setContent(html.toString())
  await page.evaluate(() => document.fonts.ready)
  await win.waitFor()

  const capture = async (name, check, wide = 1440, height = 900) => {
    await page.mouse.move(0, 0)
    await page.waitForTimeout(625)
    const info = await win.evaluate(n => [
      n.offsetWidth,
      n.offsetHeight,
      n.style.transform,
      n.innerText.replace(/\s+/g, ' '),
    ])
    assert.equal(info[0], wide)
    assert.equal(info[1], height)
    assert.equal(info[2], 'scale(1)')
    const txt = info[3]
    if (check) assert(txt.includes(check), name + ' missing ' + check + ' ' + txt.slice(-125))
    console.log(name, wide, height)
    await win.screenshot({
      path: join(target, 'design-' + name + '.png'),
      animations: 'disabled',
      caret: 'hide',
    })
  }
  const nav = async selector => {
    const item = win.locator(selector).first()
    await item.click()
    await page.waitForTimeout(420)
  }
  await capture('why', '+4.2%')
  await key('Control+k')
  await win.locator('#find').fill('放量')
  await capture('search')
  await key('Escape')
  for (const [n, k] of [
    ['2', 'teams'],
    ['3', 'experiments'],
    ['4', 'account'],
  ]) {
    await key(n)
    await capture(k)
  }
  await step(1, 2)
  await capture('replay', '10:33:01')
  await key('2')
  await capture('early-team', '10:33:01')
  await step(1, 1)
  await nav('a[href="#daily"]')
  await capture('candles', '日K')
  await nav('a[href="#watch"]')
  await key('w')
  await capture('market', '逐笔成交')
  await nav('a[href="#compare"]')
  await capture('comparison', '白杉光学')
  await step(2, 10)
  await page.locator('#narrow').click()
  await page.locator('#dark').click()
  await page.locator('#hide').click()
  await page.waitForTimeout(510)
  await nav('button[data-act="ev:L081"]')
  await capture('picked', '2026-12-09', 900, 860)
  await nav('button[data-act="f:时间待核"]')
  await capture('filtered', '时间待核', 900, 860)
  // R1 corrects a defect in this archived specimen. Record the inconsistency, not as a desired app outcome.
  const selected = await win.innerText()
  assert(selected.includes('L037') && selected.includes('2026-06-22') && selected.includes('L081'))
  assert.equal(await win.locator('tr[data-act="ev:L037"]').count(), 0)
  assert.equal(await win.locator('tr[data-act="ev:L081"]').count(), 1)

  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
