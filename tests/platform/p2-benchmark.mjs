// Inspect only the single-file synthetic D20 comparison. No network or user files.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium, expect } from '@playwright/test'

const base = 'docs/evidence/p2/'
const url = pathToFileURL(resolve(base + 'benchmark.html')).href
const text = await readFile(base + 'benchmark.html', 'utf8')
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
          'main,.qr-bm-root,.qr-bm-entry,.qr-bm-card,.qr-bm-strip,.qr-bm-q,.qr-bm-answer,.qr-bm-cell,.qr-bm-controls,.qr-bm-cost,.qr-bm-grid,.qr-bm-header',
        ),
      ]
        .filter(n => n.scrollWidth > n.clientWidth + 1)
        .map(n => [n.className, n.scrollWidth, n.clientWidth]),
    )
  const layout = process.argv[2] === '--layout'
  assert.ok(!layout || !process.env.GITHUB_ACTIONS)
  if (layout) await page.setContent(text)
  else await page.goto(url)
  const data = $('.qr-bm-data'),
    current = $('.qr-bm-current'),
    questions = $('.qr-bm-q')
  const before = $('.qr-bm-card').first(),
    after = $('.qr-bm-card').last()
  const input = $('input[type=file]')
  const file = await readFile(base + 'benchmark.csv')
  const upload = async buffer => input.setInputFiles({ name: 'demo.csv', mimeType: 'text/csv', buffer })
  await expect(before).toContainText('94.12%')
  await expect(after).toContainText('88.24%')
  await expect(data).toContainText('共同可比 17 题')
  await expect(current).toContainText('第 2 题 · 只有乙答对')
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme })
    for (const width of [320, 390, 768, 1024, 1366]) {
      await page.setViewportSize({ width, height: width > 900 ? 980 : 852 })
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.evaluate(
        () => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok))),
      )
      if (shots && [390, 1366].includes(width))
        await page.screenshot({ path: join(shots, 'benchmark-' + colorScheme + '-' + width + '.png') })
      assert.deepEqual(await fits(), [])
      await questions.nth(17).tap()
      await expect(current).toContainText('恰好 60 秒')
      await questions.nth(17).focus()
      await page.keyboard.press('ArrowRight')
      await expect(questions.nth(18)).toBeFocused()
      await expect(current).toContainText('61 秒')
      await page.keyboard.press('End')
      await expect(current).toContainText('未见回执')
      await page.keyboard.press('Home')
      await expect(questions.first()).toBeFocused()
      await page.keyboard.press('ArrowDown')
      assert.ok(
        (await questions.nth(5).getAttribute('aria-pressed')) === 'true' ||
          (await questions.nth(10).getAttribute('aria-pressed')) === 'true',
      )
      await choose('复核条件', 'exposed')
      await expect(data).toContainText('共同可比 14 题')
      await expect(current).toContainText('先看摘要')
      assert.deepEqual(await fits(), [])
      await choose('复核条件', 'baseline')
    }
  }
  await choose('复核条件', 'second')
  await expect(current).toContainText('同版加审')
  await expect($('.qr-bm-cost').first()).toContainText('40 分')
  await choose('配对通道', 2)
  await choose('复核条件', 'disjoint')
  await expect(by('combobox', '配对通道')).toBeDisabled()
  await expect(before).toContainText('没有共同题')
  await expect(after).toContainText('9 / 20')
  await choose('观察时点', 0)
  await expect($('main')).toContainText('还没有到期的题')
  await expect(questions).toHaveCount(0)
  await choose('复核条件', 'baseline')
  await choose('配对通道', 1)
  await choose('观察时点', 10)
  await expect(questions).toHaveCount(10)
  await expect(current).toContainText('105 分')
  await expect(current).not.toContainText('回执冲突')
  await choose('观察时点', 15)
  await expect(current).toContainText('回执冲突')
  await expect(current).toContainText('曾见用量 270、270')
  await expect(current).toContainText('第 65 秒')
  await questions.nth(11).tap()
  await expect(current).toContainText('第 75 秒收到相同回执')
  await questions.nth(3).tap()
  await expect(current).toContainText('任务错配')
  await expect(current).toContainText('270 单位 / 4 分')
  await choose('观察时点', 20)
  await expect($('.qr-bm-cost').last()).toContainText('5 笔')
  await page.getByText('差异有多大', { exact: true }).click()
  await expect(data).toContainText('方向不同 3 题')
  for (const width of [320, 390, 1366]) {
    await page.setViewportSize({ width, height: 852 })
    assert.deepEqual(await fits(), [])
    if (shots && width === 390)
      await $('.qr-bm-answer').screenshot({ path: join(shots, 'benchmark-conflict.png') })
  }
  await choose('数据', 'personal')
  await expect(data).toHaveCount(0)
  await page.getByText('表头和填写说明', { exact: true }).click()
  await page.setViewportSize({ width: 320, height: 820 })
  await upload(file)
  await expect(before).toContainText('94.12%')
  await expect(data).toContainText('甲方')
  await expect($('main')).not.toContainText('OpenAI')
  await expect(input).toHaveValue('')
  assert.deepEqual(await fits(), [])
  await upload(Buffer.from('x,=1+1,private-name'))
  await expect($('[role=status]')).toContainText('表头')
  await expect($('main')).not.toContainText('private-name')
  await expect(data).toHaveCount(0)
  await upload(file)
  await expect(data).toHaveCount(1)
  await upload(Buffer.alloc(8193))
  await expect($('[role=status]')).toContainText('8192')
  await expect(data).toHaveCount(0)
  await upload(file)
  await expect(before).toContainText('94.12%')
  await by('button', '清除本表').tap()
  await expect(data).toHaveCount(0)
  await upload(file)
  await expect(data).toHaveCount(1)
  await choose('数据', 'demo')
  await expect($('main')).not.toContainText('甲方')
  await choose('数据', 'personal')
  await expect(data).toHaveCount(0)
  // Suspend a File read until after clear or navigation. It must never restore old figures.
  await page.evaluate(() => {
    const load = File.prototype.arrayBuffer
    File.prototype.arrayBuffer = function () {
      return new Promise(ok => {
        window.resumeBenchmark = () => ok(load.call(this))
      })
    }
  })
  for (const leave of [false, true]) {
    await upload(file)
    await expect($('[role=status]')).toContainText('正在核对')
    if (leave) await choose('数据', 'demo')
    else await by('button', '清除本表').click()
    await page.evaluate(async () => {
      await window.resumeBenchmark()
      await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
    })
    await expect($('main')).not.toContainText('甲方')
    if (!leave) await expect(data).toHaveCount(0)
  }
  await page.reload()
  if (layout) await page.setContent(text)
  await expect(before).toContainText('94.12%')
  assert.deepEqual(error, [])
  console.log(
    'D20: 10 layouts, exact cutoffs, touch, late conflicts, replay, numeric input, stale reads and zero external requests',
  )
} finally {
  await browser.close()
}
