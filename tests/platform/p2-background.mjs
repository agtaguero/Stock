// Inspect only the single-file notification exercise. No network or user files.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium, expect } from '@playwright/test'

const base = 'docs/evidence/p2/'
const url = pathToFileURL(resolve(base + 'background.html')).href
const text = await readFile(base + 'background.html', 'utf8')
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
  const trial = JSON.parse(await readFile(base + 'background.json', 'utf8'))
  const fits = () =>
    page.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll(
          'main, .qr-bg-root, .qr-bg-grid, .qr-bg-fields, .qr-bg-card, .qr-bg-desc, .qr-bg-controls,.qr-bg-event,.qr-bg-result,.qr-bg-nav,body',
        ),
      ]
        .filter(n => n.scrollWidth > n.clientWidth + 1)
        .map(n => [n.className, n.scrollWidth, n.clientWidth]),
    )
  const layout = process.argv[2] === '--layout'
  assert.ok(!layout || !process.env.GITHUB_ACTIONS)
  if (layout) await page.setContent(text)
  else await page.goto(url)
  const view = $('.qr-bg-result')
  const tab = name => by('button', name)
  const status = $('.qr-bg-state')
  const states = async () => (await status.allTextContents()).map(v => v === '可交接')
  await expect(status).toHaveText(['可交接', '不交接'])
  await expect(view).toContainText('证实送达 0 路')
  await tab('断网补齐').press('Enter')
  await expect(view).toContainText('只交接 M9.2')
  await choose('恢复同步', 1560)
  await expect(view).toContainText('没有可交接版本')
  await expect(view).toContainText('未确认收到上一版')
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme })
    for (const width of [320, 390, 768, 1024, 1366]) {
      await page.setViewportSize({ width, height: width < 700 ? 844 : 960 })
      await tab('关窗').tap()
      assert.deepEqual(await fits(), [])
      if (shots)
        await page.screenshot({ path: join(shots, 'background-' + scheme + '-' + width + '.png') })
      await tab('断网补齐').tap()
      assert.deepEqual(await fits(), [])
      await tab('更正').tap()
      await choose('核对时刻', 60)
      await expect(view).toContainText('邮件仍只有受理记录')
      await choose('核对时刻', 61)
      await expect(view).toContainText('09:55:40 送达，09:56:01 才获知')
      await expect(view).toContainText('未交接更正')
      assert.deepEqual(await fits(), [])
      if (shots && width === 390 && scheme === 'dark')
        await page.screenshot({ path: join(shots, 'background-proof.png') })
      await tab('报告').tap()
      await expect(view).toContainText('只允许开窗时投递')
      await choose('邮件许可', 'continue')
      await expect(view).toContainText('关窗时不交接完整邮件')
      assert.deepEqual(await fits(), [])
      await choose('邮件许可', 'window')
      await tab('重启').tap()
      await expect(view).toContainText('不新增交接')
      assert.deepEqual(await fits(), [])
    }
  }
  await tab('关窗').click()
  assert.equal(trial.attempts.length, 144)
  const prior = new Map()
  async function select(name, v) {
    if (prior.get(name) === v) return
    await choose(name, v)
    prior.set(name, v)
  }
  for (const d of trial.attempts) {
    await select('窗口状态', d.visible ? 'open' : 'closed')
    await select('网络状态', d.link)
    await select('手机许可', d.phone)
    await select('邮件许可', d.email)
    await select('计划日期', d.plan)
    assert.deepEqual(await states(), d.sent)
    assert.ok((await view.textContent()).includes(d.plan + '.1'))
  }
  await tab('断网补齐').click()
  assert.equal(trial.reconnect.length, 12)
  for (const d of trial.reconnect) {
    await select('计划日期', d.plan)
    await select('恢复同步', d.delay)
    const available = d.handed[0]?.[0]
    const body = await view.textContent()
    assert.ok(body.includes(available ? '只交接 ' + available : '没有可交接版本'))
    assert.equal(await view.locator('.qr-bg-event').count(), d.journal.length)
    for (const ev of d.journal) assert.ok(body.includes(ev.message))
  }
  await tab('报告').click()
  await select('网络状态', 'ready')
  assert.equal(trial.reports.length, 54)
  for (const d of trial.reports) {
    await select('报告期', d.period)
    await select('窗口状态', d.visible ? 'open' : 'closed')
    await select('报告形式', d.channel === 'phone' ? 'phone' : d.mode)
    await select(d.channel === 'phone' ? '手机许可' : '邮件许可', d.permit)
    assert.deepEqual(await states(), [d.handed])
  }
  await choose('窗口状态', 'open')
  await choose('完整邮件身份核验', 'no')
  await expect(view).toContainText('分别核验身份')
  await tab('重启').press('Space')
  for (const channel of ['phone', 'email']) {
    await choose('测试渠道', channel)
    for (let point = 0; point < 8; point++) {
      await choose('退出时点', point)
      assert.ok((await view.textContent()).includes(point < 3 ? '允许首次交接' : '不新增交接'))
    }
  }
  if (layout) await page.setContent(text)
  else await page.reload()
  await expect(status).toHaveText(['可交接', '不交接'])
  await expect(by('combobox', '计划日期')).toHaveValue('M9')
  assert.deepEqual(error, [])
  console.log(
    'B-BG/1 verified: 144 notice paths, 12 reconnects, 54 reports, 16 restarts, 10 layouts, no external requests.',
  )
} finally {
  await browser.close()
}
