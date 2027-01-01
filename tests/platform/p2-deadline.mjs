// Inspect only the single-file offline comparison using public synthetic rows. No network or user files.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium, expect } from '@playwright/test'

const base = 'docs/evidence/p2/'
const url = pathToFileURL(resolve(base + 'team-deadline.html')).href
const text = await readFile(base + 'team-deadline.html', 'utf8')
for (const element of ['script', 'style']) {
  const blocks = Array.from(
    text.matchAll(new RegExp('<' + element + '>([\\s\\S]*?)</' + element + '>', 'g')),
  )
  assert.equal(blocks.length, 1)
  const hash = createHash('sha256').update(blocks[0][1]).digest('base64')
  assert.ok(text.includes(element + "-src 'sha256-" + hash + "'"))
}
for (const policy of [
  'default-src',
  'connect-src',
  'object-src',
  'frame-src',
  'form-action',
  'worker-src',
  'img-src',
  'base-uri',
])
  assert.ok(text.includes(policy + " 'none'"))
assert.doesNotMatch(
  text,
  /https?:\/\/|__BUNDLE__|__PANEL__|localStorage|sessionStorage|indexedDB|\bfetch\b|\bWebSocket\b/i,
)
const shots = process.env.GUANCHAO_SHOTS
if (shots) await mkdir(shots, { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_BIN,
  headless: true,
  args: [
    '--disable-background-networking',
    '--disable-gpu',
    '--num-raster-threads=1',
    '--renderer-process-limit=1',
  ],
})
try {
  const page = await browser.newPage({
    locale: 'zh-CN',
    offline: true,
    hasTouch: true,
    serviceWorkers: 'block',
  })
  const error = []
  page.on('request', r => {
    if (r.url() !== url || r.resourceType() !== 'document') error.push(r.resourceType())
  })
  page.on('pageerror', e => error.push(e.message))
  page.on('console', m => {
    if (m.type() === 'error') error.push(m.text().slice(0, 150))
  })
  for (const ev of ['download', 'popup', 'dialog']) page.on(ev, () => error.push(ev))
  page.setDefaultTimeout(9000)
  const $ = v => page.locator(v)
  const by = (role, name) => page.getByRole(role, { name, exact: true })
  const choose = (name, item) => by('combobox', name).selectOption(String(item))
  const fits = () =>
    page.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll(
          'main,.qr-dl-review,.qr-dl-top,.qr-dl-status,.qr-dl-head,.qr-dl-section,.qr-dl-accounts,.qr-dl-item,.qr-dl-stamp,.qr-dl-stops,.qr-dl-choice,.qr-dl-when,.qr-dl-cost,.qr-pair,.qr-dl-role',
        ),
      ]
        .filter(n => n.scrollWidth > n.clientWidth + 1)
        .map(n => [n.className, n.scrollWidth, n.clientWidth]),
    )
  const layout = process.argv[2] === '--layout'
  assert.ok(!layout || !process.env.GITHUB_ACTIONS)
  if (layout) await page.setContent(text)
  else await page.goto(url)

  const outcome = page.getByRole('status')
  const setScenario = v => choose('复核情景', v)
  const title = $('.qr-dl-head')
  const second = $('.qr-dl-item').nth(1)
  const tap = label => by('button', label).tap()
  await expect(title).toHaveText(/沿用旧版.*72.70%/)
  await expect(second).toContainText('本周已核销3 单位')
  await by('combobox', '反证计量').press('ArrowUp')
  await expect(title).toHaveText(/主动全现金.*77.80%/)
  await choose('研究答卷', 160)
  await expect(outcome).toContainText('最早 15:48:01')
  await choose('研究答卷', 0)
  await expect(outcome).toContainText('未凑齐')
  await tap('还原示例')
  await expect(outcome).toContainText('恰好到团队截止')
  await expect(by('combobox', '反证计量')).toHaveValue('159')
  await setScenario('lateMeter')
  await expect(second).toContainText('待计量')
  await expect(second).toContainText('仍待核对2 单位')
  await tap('团队截止 · 15:48:00')
  await expect(second).toContainText('仍待核对2 单位')
  await tap('使用核验 · 15:50:01')
  await expect(second).toContainText('本周已核销3 单位')
  await expect(outcome).toContainText('最早 15:48:21')
  await setScenario('restart')
  await expect(title).toContainText('不生成目标')
  await expect(second).toContainText('接管后停用')
  await expect(outcome).not.toContainText('72.70%')
  await setScenario('withdraw')
  await expect(outcome).toContainText('15:47:59 签署全现金')
  await expect(outcome).toContainText('冻结')
  await expect(outcome).not.toContainText('77.80%')
  await tap('还原示例')
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme })
    for (const zoom of [100, 130]) {
      await page.evaluate(z => {
        document.documentElement.style.fontSize = z + '%'
      }, zoom)
      for (const width of [320, 390, 768, 1024, 1366]) {
        await page.setViewportSize({ width, height: width > 900 ? 1024 : 852 })
        await page.evaluate(() => window.scrollTo(0, 0))
        await page.evaluate(
          () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))),
        )
        if (shots && zoom === 100 && [390, 1366].includes(width))
          await page.screenshot({ path: join(shots, 'deadline-' + colorScheme + '-' + width + '.png') })
        assert.deepEqual(await fits(), [])

        await tap('使用核验 · 15:50:01')
        await setScenario('budget')
        await expect(outcome).toContainText('旧预算')
        await expect($('.qr-dl-choice')).toBeHidden()
        await $('summary').tap()
        assert.deepEqual(await fits(), [])
        await $('summary').tap()
        await tap('还原示例')
      }
    }
    const values = await by('combobox', '复核情景')
      .locator('option')
      .evaluateAll(nodes => nodes.map(n => n.value))
    assert.equal(values.length, 20)
    for (const value of values) {
      await setScenario(value)
      assert.deepEqual(await fits(), [])
      assert.doesNotMatch(await outcome.innerText(), /undefined|null|NaN/)
    }
  }
  if (!layout)
    assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0])
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')))
  await expect($('.qr-dl-review')).toHaveCount(0)
  if (layout) await page.setContent(text)
  else await page.reload()
  await expect(outcome).toContainText('恰好到团队截止')
  assert.deepEqual(error, [])
  console.log(
    'Deadline. 20 layouts, 20 scenarios, keyboard, touch, reset, restart and delayed metering, no external requests',
  )
} finally {
  await browser.close()
}
