// Test only the sealed output. All input files are constructed from anonymous fixtures.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium, expect } from '@playwright/test'

const base = 'docs/evidence/p19/'
const url = pathToFileURL(resolve(base + 'five-minute.html')).href
const text = await readFile(base + 'five-minute.html', 'utf8')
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
  const press = name => by('button', name).tap()
  const upload = (index, raw) =>
    $('input[type=file]')
      .nth(index)
      .setInputFiles({ name: 'hidden-784271.csv', mimeType: 'text/csv', buffer: Buffer.from(raw) })
  const header = (await readFile(base + 'five-minute-template.csv', 'utf8')).trim()
  const records = Array.from({ length: 48 }, (_, n) => {
    const t = (n < 24 ? 570 : 780) + 5 * ((n % 24) + 1)
    return [
      '2026-03-27',
      '20260327' +
        String(Math.floor(t / 60)).padStart(2, '0') +
        String(t % 60).padStart(2, '0') +
        '00000',
      'sh.600667',
      26.15,
      26.57,
      25.98,
      26.25,
      300,
      7875,
      3,
    ].join(',')
  })
  const raw = [header, ...records].join('\n')
  const check = async label => {
    const issues = await page.evaluate(() => {
      const mistakes = []
      if (document.documentElement.scrollWidth > innerWidth + 1) mistakes.push('body overflow')
      for (const el of document.querySelectorAll(
        '.five-top,.five-values,.five-field,.five-point,.five-totals,.five-actions,button,select',
      )) {
        const rect = el.getBoundingClientRect()
        if (!rect.width) continue
        if (rect.left < 0 || rect.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1)
          mistakes.push(el.className + ' ' + rect.width)
      }
      return mistakes
    })
    assert.deepEqual(issues, [], label)
  }
  const shot = async file => {
    if (shots) await page.screenshot({ path: join(shots, file + '.png'), fullPage: true })
  }
  const layout = process.argv[2] === '--layout'
  assert.ok(!layout || !process.env.GITHUB_ACTIONS)
  if (layout) await page.setContent(text)
  else await page.goto(url)
  const storage = () =>
    layout ? 'opaque origin' : page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
  const before = await storage()
  const choice = '五分钟线日期'
  const slider = by('slider', '五分钟结束时刻')
  for (const mode of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: mode })
    for (const width of [320, 390, 768, 1040, 1366]) {
      await page.setViewportSize({ width, height: 920 })
      await check('empty ' + mode + width)
      await press('查看虚构样例')
      await expect($('.five-meta')).toContainText('186 条 · 5 个开市日')
      await expect($('.five-point')).toContainText('15:00')
      await expect($('.five-totals')).toContainText('48 / 48')
      await check(mode + width)
      if (width === 390 || width === 1366) await shot('five-' + mode + '-' + width)
      await press('前一日')
      await expect($('.five-totals')).toContainText('零成交1')
      await choose(choice, 2)
      await expect($('.five-totals')).toContainText('缺段6')
      await slider.press('Home')
      await expect($('.five-point')).toContainText('09:35')
      await slider.press('End')
      await expect($('.five-point')).toContainText('15:00')
      const rect = await $('.five-canvas').boundingBox()
      await page.touchscreen.tap(rect.x + (rect.width * 24.5) / 48, rect.y + rect.height * 0.5)
      await expect($('.five-point')).toContainText('13:05 · 缺段')
      if (width === 390 && mode === 'light') await shot('five-gap-390')
      await press('前一日')
      await expect($('.five-hint').filter({ hasText: '文件整日缺失' })).toBeVisible()
      await expect($('.five-totals')).toContainText('0 / 48')
      await check(mode + width + ' empty day')
      await $('summary').filter({ hasText: '展开 48' }).tap()
      await expect($('.five-table tbody tr')).toHaveCount(48)
      await check(mode + width + ' table')
      await press('清空')
      await expect($('.five-results')).toBeEmpty()
      await expect(by('button', '选择五分钟 CSV')).toBeFocused()
    }
  }
  await upload(0, raw)
  await expect($('.five-title')).toContainText('600667.SH')
  await expect($('.five-values')).toContainText('7,875.00')
  await expect($('.five-hint').filter({ hasText: '14,400 股' })).toBeVisible()
  await expect($('body')).not.toContainText('hidden-784271')
  if (!layout)
    await expect($('.five-results')).toContainText(createHash('sha256').update(raw).digest('hex'))
  await upload(0, raw + '\n' + records[1])
  await expect($('.five-message')).toContainText('同日时段重复')
  await expect($('.five-results')).toBeEmpty()
  await expect($('body')).not.toContainText('600667.SH')
  await upload(0, 'marker-test,DO_NOT_LEAK\n0,0')
  await expect($('.five-message')).toContainText('表头')
  await expect($('body')).not.toContainText('DO_NOT_LEAK')
  await upload(0, Buffer.alloc(4194305))
  await expect($('.five-message')).toContainText('4 MiB')
  await upload(0, raw)
  await expect($('.five-title')).toContainText('600667.SH')
  assert.equal(await storage(), before)
  if (layout) await press('清空')
  else await page.reload()
  await expect($('.five-results')).toBeEmpty()
  assert.equal(await storage(), before)
  assert.deepEqual(error, [])
  if (layout) console.log('Synthetic layout check only. File URLs and storage are checked on Ubuntu.')
  else
    console.log(
      'Offline five-minute charts verified, two themes at five widths. No requests, dialogs, storage or automatic quote comparison.',
    )
} finally {
  await browser.close()
}
