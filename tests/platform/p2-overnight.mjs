// Inspect only the single-file synthetic overnight journal. No network or user files.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium, expect } from '@playwright/test'

const base = 'docs/evidence/p2/'
const url = pathToFileURL(resolve(base + 'overnight.html')).href
const text = await readFile(base + 'overnight.html', 'utf8')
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
          'main,.qr-roll,.qr-rl-scenarios,.qr-rl-day,.qr-rl-details,.qr-rl-entry,.qr-rl-fill,.qr-rl-bridge,.qr-rl-tabs,.qr-rl-letter,.qr-pair,.qr-rl-log',
        ),
      ]
        .filter(n => n.scrollWidth > n.clientWidth + 1)
        .map(n => [n.className, n.scrollWidth, n.clientWidth]),
    )
  const layout = process.argv[2] === '--layout'
  assert.ok(!layout || !process.env.GITHUB_ACTIONS)
  if (layout) await page.setContent(text)
  else await page.goto(url)
  const days = $('.qr-rl-day'),
    first = days.first(),
    second = days.last(),
    held = $('.qr-rl-bridge strong')
  const reset = by('button', '重置')
  const change = by('combobox', '首次连接')
  const account = page.getByText('核对观察账户与每一笔冻结', { exact: true })
  await expect(first).toContainText('14:55:29')
  await expect(first).toContainText('还剩 1 秒')
  await expect(held).toHaveText('100 股')
  await expect(second).toContainText('可卖股数不足')
  await expect($('.qr-rl-letter').first()).toContainText('14:54:37')
  await expect($('.qr-rl-letter').last()).toContainText('14:55:05')
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme })
    for (const width of [320, 390, 768, 1024, 1366]) {
      await page.setViewportSize({ width, height: width > 900 ? 980 : 852 })
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.evaluate(
        () => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok))),
      )
      if (shots && [390, 1366].includes(width))
        await page.screenshot({ path: join(shots, 'overnight-' + colorScheme + '-' + width + '.png') })
      assert.deepEqual(await fits(), [])
      await account.tap()
      await expect($('.qr-rl-log').first()).toContainText('重复不计')
      await expect($('.qr-rl-log').last()).toContainText('没有冻结')
      await $('.qr-rl-tab').nth(3).tap()
      await expect($('.qr-rl-private')).toContainText('10.0250 元')
      assert.deepEqual(await fits(), [])
      await reset.tap()
    }
  }
  await page.setViewportSize({ width: 390, height: 852 })
  await by('button', '第 20 秒').press('Enter')
  await expect(first).toContainText('与截止同秒')
  await expect(held).toHaveText('0 股')
  await by('button', '第 21 秒').tap()
  await expect(first).toContainText('未交接首版')
  await expect($('.qr-rl-channel')).toContainText('已错过本版')
  await by('button', '开场在线').tap()
  await expect(held).toHaveText('200 股')
  await expect(second).toContainText('全部成交')
  await choose('节后许可', 'none')
  await expect(second).toContainText('未交接首版')
  await $('.qr-rl-tab').nth(4).tap()
  await expect($('.qr-rl-channel')).toContainText('本路未续许可')
  await choose('节后许可', 'email')
  await expect(second).toContainText('部分成交')
  await expect($('.qr-rl-letter').last()).toContainText('09:30:46')
  await account.tap()
  await expect($('.qr-rl-log').last()).toContainText('09:36:01')
  await expect($('.qr-rl-log').last()).toContainText('截止同秒不计')
  assert.deepEqual(await fits(), [])
  await choose('首次连接', 'no_phone')
  await choose('观察渠道', 'phone')
  await expect(first).toContainText('未证实送达')
  await choose('首次连接', 'late')
  await choose('节后许可', 'both')
  await expect(first).toContainText('与截止同秒')
  await expect(second).toContainText('与截止同秒')
  await choose('等待时间', 0)
  await expect(by('combobox', '观察渠道')).toBeDisabled()
  await expect(held).toHaveText('400 股')
  await page.getByText('本金与前序账户', { exact: true }).tap()
  await choose('期初本金', 100000)
  await choose('同秒申请', 'B1')
  await $('.qr-rl-tab').nth(3).tap()
  await expect($('.qr-rl-channel')).toContainText('没有剩余股数可撤')
  await expect(first).toContainText('全部成交')
  await reset.tap()
  await expect(change).toHaveValue('just')
  await expect(held).toHaveText('100 股')
  await expect(by('combobox', '观察渠道')).toBeEnabled()
  await expect($('.qr-rl-totals')).toContainText('−9.01 元')
  await page.reload()
  if (layout) await page.setContent(text)
  await expect(change).toHaveValue('just')
  assert.deepEqual(error, [])
  console.log(
    'B-ROLL / 1. 10 layouts, keyboard, touch, consent, proof, holdings and reset, no external requests',
  )
} finally {
  await browser.close()
}
