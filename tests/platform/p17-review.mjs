import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { readFile } from 'node:fs/promises'
const source = process.argv[2]
assert(source?.endsWith('.html'), 'Pass the self-contained P1.7 review file.')
const out = process.env.GUANCHAO_SHOTS
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_BIN,
  headless: true,
  args: ['--disable-gpu', '--disable-background-networking'],
})
const issues = []
const context = await browser.newContext({
  offline: true,
  locale: 'zh-CN',
  viewport: { width: 1440, height: 1000 },
})
const page = await context.newPage()
page.on('pageerror', e => issues.push(e.message))
page.on('console', m => {
  if (m.type() === 'error') issues.push(m.text().slice(0, 130))
})
page.on('request', r => {
  if (!r.url().startsWith('data:')) issues.push('external request')
})
page.setDefaultTimeout(6000)
const active = page.locator('.pane:not([hidden]) img')
const images = new Set()
const check = async (n, w = 1440, h = 900) => {
  const info = await active.evaluateAll(async nodes =>
    Promise.all(
      nodes.map(async img => {
        await img.decode()
        return [
          img.naturalWidth,
          img.naturalHeight,
          img.dataset.name,
          img.src.startsWith('data:image/png;base64,'),
        ]
      }),
    ),
  )
  assert.equal(info.length, n)
  for (const [iw, ih, id, inline] of info) {
    assert.deepEqual([iw, ih, inline], [w, h, true], id)
    images.add(id)
  }
  assert.equal(await page.isVisible('#missing'), false)
}
const tool = async key => page.click('[data-mode="' + key + '"]')
const capture = async file => {
  if (!out) return
  await page.waitForTimeout(100)
  await page.screenshot({ path: out + '/' + file + '.png', fullPage: true })
}
try {
  await page.setContent(await readFile(source, 'utf8'))
  await page.waitForSelector('nav button')
  assert.equal(await page.locator('nav button').count(), 14)
  await check(2)
  await capture('first')
  const range = page.locator('#grip')
  const area = await range.boundingBox()
  await page.mouse.move(area.x + area.width * 0.44, area.y + area.height / 2)
  await page.mouse.down()
  await page.mouse.move(area.x + area.width * 0.76, area.y + area.height / 2, { steps: 5 })
  await page.mouse.up()
  assert.equal(await range.getAttribute('aria-valuenow'), '76')
  for (const [key, v] of [
    ['Home', 0],
    ['ArrowRight', 2],
    ['PageUp', 12],
    ['End', 100],
    ['ArrowLeft', 98],
    ['PageDown', 88],
  ]) {
    await range.press(key)
    assert.equal(Number(await range.getAttribute('aria-valuenow')), v)
  }
  await page.keyboard.press('j')
  assert.equal(await page.textContent('#count'), '02 / 14')
  await page.keyboard.press('k')
  assert.equal(await page.textContent('#count'), '01 / 14')
  await page.click('[data-left=p0]')
  assert.equal(await active.first().getAttribute('data-name'), 'p0-why.png')
  await tool('three')
  for (let i = 0; i < 14; i++) {
    await page.locator('nav button').nth(i).click()
    const [w, h] = i === 10 ? [900, 860] : i === 11 ? [426, 750] : [1440, 900]
    await check(i < 11 ? 3 : 2, w, h)
    if (i === 10) {
      await capture('r1')
      await page.click('[data-step=picked]')
      await check(3, 900, 860)
      assert.deepEqual(await active.evaluateAll(a => a.map(x => x.dataset.name)), [
        'design-picked.png',
        'p0-filtered.png',
        'p17-picked.png',
      ])
      await page.click('[data-step=filtered]')
      await check(3, 900, 860)
    }
  }
  assert.equal(images.size, 41)
  await page.click('#next')
  await check(3)
  await tool('new')
  await check(1)
  await page.selectOption('#zoom', '2')
  assert.equal(await page.locator('#frame').evaluate(n => n.scrollWidth > 2700), true)
  await page.selectOption('#zoom', '0')
  await tool('slide')
  await page.click('[data-left=design]')
  await range.press('Home')
  for (let i = 0; i < 21; i++) await range.press('ArrowRight')
  let count = 0
  for (const width of [320, 360, 390, 426, 600, 650, 700, 768, 900, 934, 1024, 1190, 1440]) {
    await page.setViewportSize({ width, height: 850 })
    if (width <= 934) await page.selectOption('#menu', '10')
    else await page.locator('nav button').nth(10).click()
    for (const mode of ['slide', 'pair', 'three', 'new']) {
      await tool(mode)
      await page.waitForTimeout(40)
      const stats = await page.evaluate(() => {
        const over = [
          ...document.querySelectorAll('body,button,select,article,.tools,.title,.state,#frame'),
        ]
          .filter(x => x.getBoundingClientRect().width && x.scrollWidth > x.clientWidth + 2)
          .map(e => [e.id || e.tagName, e.scrollWidth, e.clientWidth])
        const r = document.querySelector('#menu').getBoundingClientRect()
        const p = document.querySelector('.pager').getBoundingClientRect()
        if (r.width && r.right > p.left && r.bottom > p.top && r.top < p.bottom)
          over.push(['menu on pager', r.right, p.left])
        return over
      })
      assert.deepEqual(stats, [], width + ' ' + mode + ' ' + JSON.stringify(stats))
      count++
      if (width === 390 && mode === 'pair') await capture('mobile')
      if (width === 1440 && mode === 'pair') await capture('pair')
    }
  }
  assert.deepEqual(issues, [])
  console.log(
    '41/41 images, slider, keyboard, 14 scenes, two selection steps, ' +
      count +
      ' viewports and modes, 0 requests',
  )
} finally {
  if (issues.length) console.log(issues.slice(0, 3))
  await browser.close()
}
