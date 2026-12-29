// Offline browser round-trip using only the built-in synthetic exercises.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'
const source = process.argv[2]
assert(source?.endsWith('.html'), 'Pass the self-contained minutes checker.')
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_BIN,
  headless: true,
  args: ['--disable-gpu', '--disable-background-networking'],
})
try {
  const errors = []
  const page = await browser.newPage({
    offline: true,
    acceptDownloads: true,
    locale: 'zh-CN',
    viewport: { width: 1380, height: 980 },
  })
  page.setDefaultTimeout(5000)
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 100))
  })
  page.on('request', r => {
    if (!r.url().startsWith('blob:')) errors.push('Unexpected external request')
  })
  await page.setContent(await readFile(source, 'utf8'))
  const loc = id => page.locator('#' + id)
  const text = id => loc(id).textContent()
  const check = async (id, s) => assert.equal(await text(id), s)
  const scene = async k => page.click('[data-example="' + k + '"]')
  const capture = async name => {
    if (process.env.GUANCHAO_SHOTS)
      await page.screenshot({ path: process.env.GUANCHAO_SHOTS + '/' + name + '.png', fullPage: true })
  }
  await loc('instrument').waitFor()
  await check('has', '238 / 238')
  await check('gaps', '0')
  await check('zeros', '2')
  await check('indicator', '09:30')
  assert.equal(await page.locator('#results td.different').count(), 3)
  await capture('start')
  await loc('cursor').press('End')
  await check('indicator', '15:00')
  await loc('cursor').press('ArrowLeft')
  await check('indicator', '14:59')
  assert.match(await text('description'), /零成交/)
  await loc('prev').click()
  await check('indicator', '14:58')
  await loc('next').click()
  await check('indicator', '14:59')
  const rect = await loc('am').boundingBox()
  await page.mouse.click(rect.x + rect.width * 0.505, rect.y + 5)
  await check('indicator', '10:31')
  await scene('unit')
  await check('indicator', '10:32')
  assert.match(await text('status'), /成交额超出/)
  assert.equal(await page.locator('#results td').count(), 0)
  await scene('auction')
  await check('indicator', '14:58')
  assert.match(await text('status'), /竞价/)
  await scene('gap')
  await check('indicator', '10:32')
  await check('gaps', '1')
  assert.match(await text('compare-why'), /10:32/)
  await capture('gap')
  await page.click('#how summary')
  const save = async k => {
    const [file] = await Promise.all([page.waitForEvent('download'), loc(k).click()])
    return {
      name: file.suggestedFilename(),
      mimeType: 'text/csv',
      buffer: await readFile(await file.path()),
    }
  }
  const minutes = await save('demo-min')
  const day = await save('demo-day')
  assert.equal(minutes.buffer.toString().trim().split('\n').length, 242)
  assert.equal(day.buffer.toString().trim().split('\n').length, 2)
  const upload = async (n, file) => {
    await loc(n).setInputFiles(file)
  }
  const loaded = async () => {
    await page.waitForFunction(() => document.querySelector('#origin').textContent === '本机文件')
  }
  await upload('minutes', minutes)
  await loaded()
  await check('has', '238 / 238')
  assert.match(await text('difference'), /500 股/)
  assert.equal(await loc('day-button').isEnabled(), true)
  await upload('day', day)
  await loaded()
  assert.equal(await page.locator('#results td.different').count(), 3)
  await loc('remove-day').click()
  assert.equal(await page.locator('#results td.different').count(), 0)
  await upload('day', day)
  await loaded()
  await upload('day', {
    ...day,
    buffer: Buffer.from(day.buffer.toString().replace('304999.SZ', '600000.SH')),
  })
  await loc('problem').waitFor()
  await loaded()
  assert.match(await text('problem'), /证券不同/)
  assert.equal(await page.locator('#results td.different').count(), 0)
  await upload('minutes', { ...minutes, buffer: Buffer.from([255, 254, 0, 42]) })
  await loc('problem').waitFor()
  assert.match(await text('problem'), /UTF-8/)
  await check('instrument', '')
  await check('description', '')
  await upload('minutes', { ...minutes, buffer: Buffer.alloc(384 * 1024 + 1) })
  await loc('problem').waitFor()
  assert.match(await text('problem'), /384/)
  await check('results', '')
  await upload('minutes', minutes)
  await loaded()
  await loc('clear').click()
  await check('instrument', '')
  await check('values', '')
  assert(await loc('day-button').isDisabled())
  assert.equal(
    await page
      .locator('input[type=file]')
      .evaluateAll(a => a.reduce((sum, item) => sum + item.files.length, 0)),
    0,
  )
  await page.click('#how summary')
  let layouts = 0
  for (const width of [320, 360, 390, 426, 540, 600, 768, 960, 961, 1100, 1440]) {
    await page.setViewportSize({ width, height: 840 })
    await page.emulateMedia({ colorScheme: width < 540 ? 'dark' : 'light' })
    for (const k of ['complete', 'gap', 'unit', 'auction']) {
      await scene(k)
      const overflow = await page.evaluate(() =>
        Array.from(
          document.querySelectorAll(
            'html,body,main,section,.rail,.strip,.group,.clock,button,.overview,#reader,#jumps',
          ),
        )
          .filter(n => n.clientWidth && n.scrollWidth > n.clientWidth + 2)
          .map(n => n.id || n.className || n.tagName),
      )
      assert.deepEqual(overflow, [], k + ' ' + width + ' ' + overflow)
      if (width === 390 && k === 'complete') await capture('mobile')
      layouts++
    }
  }
  assert.deepEqual(errors, [])
  console.log(
    layouts +
      ' layouts, keyboard, 2 synthetic downloads, file recheck, invalid input and clear verified offline',
  )
} finally {
  await browser.close()
}
