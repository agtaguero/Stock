// Inspect only the single-file B-YEAR archive. No network or user files.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium, expect } from '@playwright/test'

const base = 'docs/evidence/p2/'
const url = pathToFileURL(resolve(base + 'year-review.html')).href
const text = await readFile(base + 'year-review.html', 'utf8')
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
  const files = await Promise.all(
    ['Q01', 'Q02', 'Q03', 'REF'].map(k => readFile(base + 'year-' + k + '.csv', 'utf8')),
  )
  const layout = process.argv[2] === '--layout'
  assert.ok(!layout || !process.env.GITHUB_ACTIONS)
  const fits = () =>
    page.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll(
          'main,.qr-yr-root,.qr-yr-ranges,.qr-yr-results,.qr-yr-fields,.qr-yr-quotes,.qr-yr-numbers,.qr-yr-files,.qr-gap-switches,.qr-gap-panel,.qr-gap-scenario,.qr-gap-detail,button,select',
        ),
      ]
        .filter(el => el.scrollWidth > el.clientWidth + 1)
        .map(el => [el.className, el.scrollWidth, el.clientWidth]),
    )
  const open = async () => {
    if (layout) await page.setContent(text)
    else await page.goto(url)
  }
  const summary = $('.qr-yr-summary')
  const scope = $('.qr-yr-source')
  const primary = $('.qr-yr-results .qr-yr-lead b')
  const status = $('.qr-yr-results .qr-yr-pill')
  const focus = $('.qr-yr-focus')
  const audit = $('.qr-gap-panel')
  const simulated = $('.qr-gap-scenario strong')
  const visibleEdge = $('.qr-gap-head strong')
  const pick = $('.qr-yr-files input[type=file]')
  const run = by('button', '核对四份文件')
  const sample = by('button', '虚构样例')
  const personal = by('button', '使用本机四表')
  const clear = by('button', '清除四表')
  const set = (i, body) =>
    pick.nth(i).setInputFiles({
      name: 'personal_secret_' + i + '.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(body),
    })
  const populate = async data => {
    for (let i = 0; i < 4; i++) await set(i, data[i])
  }
  await open()
  await expect(primary).toHaveText(['−14.76', '+18.05'])
  await expect(status).toHaveText(['假设失败', '证据不足'])
  await expect(summary).toContainText('74 / 80 组可比')
  await expect(summary).toContainText('−2.01')
  await expect(summary).toContainText('10.0339%')
  await expect(summary).toContainText('2026-12-30、2026-12-31')
  await expect(scope).toHaveText('内置虚构四表')
  await expect($('.qr-yr-files')).toBeHidden()
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme })
    for (const width of [320, 390, 768, 1024, 1366]) {
      await page.setViewportSize({ width, height: width > 950 ? 1020 : 844 })
      await page.evaluate(() => window.scrollTo(0, 0))
      assert.deepEqual(await fits(), [])
      if (shots) await page.screenshot({ path: join(shots, 'year-' + scheme + '-' + width + '.png') })
      const cost = $('summary').filter({ hasText: '费用、等权' })
      await cost.tap()
      await expect($('.qr-yr-costs')).toContainText('−34.82')
      const raw = $('summary').filter({ hasText: '查看四份日线' })
      await raw.tap()
      assert.deepEqual(await fits(), [])
      await raw.tap()
      await cost.tap()
      const openTest = $('summary').filter({ hasText: '复核领先能否维持' })
      await openTest.tap()
      await expect(audit).toBeVisible()
      await expect(audit).toContainText('每组 −222 时刚好转正')
      await expect(audit).toContainText('去掉最有利的 3 组')
      await expect(simulated).toHaveText('+1.70 基点')
      await expect(audit.locator('.qr-gap-net')).toHaveText('B2 −2.01　对照 −20.06')
      assert.deepEqual(await fits(), [])
      if (shots && ((width === 390 && scheme === 'light') || (width === 1366 && scheme === 'dark'))) {
        await audit.evaluate(e => e.scrollIntoView({ block: 'start' }))
        await audit.screenshot({ path: join(shots, 'year-stress-' + scheme + '-' + width + '.png') })
      }
      await choose('每个缺口的假设净差', -250)
      await expect(simulated).toHaveText('−2.05 基点')
      await choose('B 队额外成本', 20)
      await expect(visibleEdge).toHaveText('−1.95 基点')
      await expect(audit.locator('.qr-gap-net')).toHaveText('B2 −22.01　对照 −20.06')
      await choose('试算对照', 2)
      await expect(visibleEdge).toHaveText('−7.24 基点')
      await choose('研究版本', 0)
      await expect(audit).toContainText('每组 +494 时刚好转正')
      assert.deepEqual(await fits(), [])
      await choose('研究版本', 1)
      await choose('试算对照', 3)
      await choose('B 队额外成本', 0)
      await choose('每个缺口的假设净差', -200)
      await choose('筛选', 1)
      await by('button', '看贡献最大组 · 2026-07-07').tap()
      await expect(focus).toContainText('2026-07-07 · 信号日')
      await expect(by('combobox', '观察窗口')).toBeFocused()
      await by('button', '看临界组 · 2026-11-10').tap()
      await expect(focus).toContainText('2026-11-10 · 信号日')
      await expect(status).toHaveText(['假设失败', '证据不足'])
      await choose('观察窗口', 0)
      await openTest.tap()
    }
  }
  await by('button', '第 1 季度，13 组可比').tap()
  await expect(audit).toHaveCount(0)
  await expect(primary).toHaveText(['−0.60', '−47.72'])
  await expect(status).toHaveText(['仅作参考', '仅作参考'])
  await choose('筛选', 1)
  const expected = [
    '入场日缺行',
    '退出日停牌',
    '信号日缺前收',
    '退出前收待核',
    '入场日单一价',
    '退出日成交量不足',
  ]
  for (let i = 0; i < expected.length; i++) {
    await expect(focus).toContainText(expected[i])
    if (i === 0) await expect(by('button', '上一组')).toBeDisabled()
    if (i === 2) {
      await expect(focus).toContainText('未选出候选')
      await page.setViewportSize({ width: 390, height: 844 })
      await focus.scrollIntoViewIfNeeded()
      if (shots) await page.screenshot({ path: join(shots, 'year-gap-390.png') })
    }
    if (i < 5) await by('button', '下一组').press('Enter')
  }
  await expect(by('button', '下一组')).toBeDisabled()
  await choose('复核区间', 0)
  await expect(summary).toContainText('33 / 39 组可比')
  await expect(summary).not.toContainText('2026-')
  await choose('复核区间', 1)
  await expect(summary).toContainText('36 / 42 组可比')
  await choose('复核区间', 2)
  await by('button', '第 4 季度，19 组可比').tap()
  await expect(primary).toHaveText(['−15.75', '+51.78'])
  await choose('筛选', 1)
  await expect(focus).toContainText('没有符合筛选')
  await personal.tap()
  await expect(run).toBeDisabled()
  await expect($('.qr-yr-files')).toBeVisible()
  await expect(summary).toHaveCount(0)
  await populate([files[0], files[1], files[2], files[2]])
  assert.deepEqual(await fits(), [])
  await run.tap()
  await expect(by('alert', '')).toContainText('四个不同标的')
  await set(3, '<script>private</script>')
  await run.tap()
  await expect(by('alert', '')).toContainText('指定对照')
  await expect($('body')).not.toContainText('private')
  await set(3, files[3])
  await run.tap()
  await expect(primary).toHaveText(['−14.76', '+18.05'])
  await expect(scope).toContainText('事后重放')
  await $('summary').filter({ hasText: '复核领先能否维持' }).press('Enter')
  await expect(audit).toContainText('额外成本达到 19 个整基点')
  await choose('试算对照', 2)
  await expect(visibleEdge).toHaveText('+12.76 基点')
  await expect($('.qr-yr-files')).toBeHidden()
  await expect($('body')).not.toContainText('personal_secret')
  assert.deepEqual(await pick.evaluateAll(els => els.map(e => e.files.length)), [0, 0, 0, 0])
  await clear.tap()
  await expect($('.qr-yr-files')).toBeHidden()
  await expect(summary).toHaveCount(0)
  await expect($('body')).not.toContainText('−14.76')
  await personal.tap()
  await set(1, '0'.repeat(256 * 1024 + 1))
  await expect(by('alert', '')).toContainText('256 KiB')
  await expect(run).toBeDisabled()
  await populate(files.map(v => v.split('\n').slice(0, 2).join('\n')))
  await run.tap()
  await expect(primary).toHaveText(['—', '—'])
  await expect(status).toHaveText(['样本不足', '样本不足'])
  await expect($('.qr-yr-baseline')).toContainText('无可比窗口')
  await $('summary').filter({ hasText: '复核领先能否维持' }).tap()
  await expect(audit).toContainText('没有可比窗口')
  await expect(simulated).toHaveCount(0)
  await expect(audit).not.toContainText('19 个整基点')
  // If the reader completes after a clear, do not bring the panel back.
  await personal.tap()
  await populate(files)
  await page.evaluate(() => {
    const later = []
    const source = File.prototype.arrayBuffer
    File.prototype.arrayBuffer = function () {
      return new Promise(resolve => later.push(() => resolve(source.call(this))))
    }
    document.querySelector('.qr-yr-run').click()
    if (later.length !== 4) throw Error('read count')
    document.querySelectorAll('.qr-yr-tools button')[2].click()
    File.prototype.arrayBuffer = source
    later.forEach(f => f())
  })
  await page.waitForTimeout(150)
  await expect(summary).toHaveCount(0)
  await sample.tap()
  await expect(primary).toHaveText(['−14.76', '+18.05'])
  await page.reload()
  if (layout) await page.setContent(text)
  await expect(scope).toHaveText('内置虚构四表')
  assert.deepEqual(error, [])
  console.log('B-YEAR gaps', { layouts: 10, direct: !layout, files: true, steps: 20 })
  console.log(
    'B-YEAR/1 verified: 161 observations, 10 layouts, four-file import, gap reasons, clear and reload. No external requests.',
  )
} finally {
  await browser.close()
}
