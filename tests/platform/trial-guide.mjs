// Check the package index on its own, then follow real links in the extracted kit.
import assert from 'node:assert/strict'
import { readFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium, expect } from '@playwright/test'

const path = resolve(process.argv[2])
const layout = process.argv[3] === '--layout'
const url = pathToFileURL(path).href
const text = await readFile(path, 'utf8')
assert.doesNotMatch(text, /https?:|<script|<form|<iframe|<base|@(PAGES|RULES|STYLE)@/i)
for (const directive of ['default', 'script', 'connect', 'worker', 'img', 'object', 'frame'])
  assert.ok(text.includes(directive + "-src 'none'"))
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

  const allowed = new Set([url])
  page.on('request', r => {
    if (!allowed.has(r.url()) || r.resourceType() !== 'document') error.push(r.resourceType())
  })
  page.on('pageerror', e => error.push(e.message))
  page.on('console', m => {
    if (m.type() === 'error') error.push(m.text().slice(0, 150))
  })
  for (const event of ['popup', 'dialog', 'download']) page.on(event, () => error.push(event))
  page.setDefaultTimeout(8000)
  const $ = selector => page.locator(selector)
  if (layout) await page.setContent(text)
  else await page.goto(url)
  await page.evaluate(() => document.fonts.ready)
  await expect($('h1')).toHaveText('从一条提醒开始')
  const counts = { all: 18, notice: 4, team: 5, model: 2, account: 4, data: 2, performance: 1 }
  const visible = $('.item:visible')
  const radio = group => $('input[value="' + group + '"]')
  const allLinks = await $('a.item').evaluateAll(items => items.map(link => link.getAttribute('href')))
  assert.equal(new Set(allLinks).size, counts.all)
  await expect($('#samples a[download]')).toHaveCount(26)
  await expect($('#blanks a[download]')).toHaveCount(6)
  await radio('all').focus()
  await page.keyboard.press('ArrowRight')
  await expect(radio('notice')).toBeChecked()
  await expect(visible).toHaveCount(counts.notice)
  await page.keyboard.press('ArrowLeft')
  await expect(visible).toHaveCount(counts.all)
  for (const [name, expected] of Object.entries(counts)) {
    await $('input[value="' + name + '"] + span').tap()
    await expect(visible).toHaveCount(expected)
    if (name !== 'all') await expect($('.item[data-group="' + name + '"]:visible')).toHaveCount(expected)
  }
  await $('input[value="all"] + span').tap()
  for (const sel of ['#desktop', '#samples', '#blanks']) {
    await $(sel + ' summary').tap()
    await expect($(sel + ' .inside')).toBeVisible()
  }
  await expect($('#desktop')).toContainText('Ctrl + Shift + K')
  let checks = 0
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme })
    for (const zoom of [100, 130]) {
      await page.evaluate(size => {
        document.documentElement.style.fontSize = size + '%'
      }, zoom)
      for (const width of [320, 390, 768, 1024, 1366]) {
        await page.setViewportSize({ width, height: width > 800 ? 880 : 844 })
        const spill = await page.evaluate(() =>
          Array.from(
            document.querySelectorAll(
              'html,main,header,nav,.brand,.lead,.path,.path b,details,summary,.catalog,.grid,.item,fieldset,.downloads,footer',
            ),
          )
            .filter(element => element.clientWidth && element.scrollWidth > element.clientWidth + 1)
            .map(el => [el.className || el.nodeName, el.clientWidth, el.scrollWidth]),
        )
        assert.deepEqual(spill, [], JSON.stringify({ colorScheme, zoom, width, spill }))
        if (shots && zoom === 100 && [390, 1366].includes(width)) {
          await page.evaluate(() => window.scrollTo(0, 0))
          await page.screenshot({ path: join(shots, 'guide-' + colorScheme + '-' + width + '.png') })
        }
        checks++
      }
    }
  }
  if (!layout) {
    for (const name of allLinks) {
      const next = new URL(name, url).href
      allowed.add(next)
      await $('a.item[href="' + name + '"]').click()
      await expect(page).toHaveURL(next)
      await expect($('body')).not.toBeEmpty()
      await page.goBack()
      await expect(page).toHaveURL(url)
    }
  }
  assert.deepEqual(error, [])
  console.log(
    'guide: ' +
      checks +
      ' layouts, keyboard + touch, 32 files, opened ' +
      (layout ? 0 : allLinks.length) +
      ' destinations',
  )
} finally {
  await browser.close()
}
