// Inspect only the single-file offline comparison using public synthetic rows. No network or user files.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium, expect } from '@playwright/test'

const base = 'docs/evidence/p2/'
const url = pathToFileURL(resolve(base + 'channel-paths.html')).href
const text = await readFile(base + 'channel-paths.html', 'utf8')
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
          'main,.qr-channel,.qr-ch-options,.qr-ch-head,.qr-ch-equation,.qr-ch-stage,.qr-ch-summary,.qr-ch-grid,.qr-ch-point,.qr-ch-wallet,.qr-ch-case,.qr-ch-pair,.qr-ch-kv,.qr-ch-outcome,.qr-ch-pager,.qr-ch-final',
        ),
      ]
        .filter(n => n.scrollWidth > n.clientWidth + 1)
        .map(n => [n.className, n.scrollWidth, n.clientWidth]),
    )
  const layout = process.argv[2] === '--layout'
  assert.ok(!layout || !process.env.GITHUB_ACTIONS)
  if (layout) await page.setContent(text)
  else await page.goto(url)
  const count = $('.qr-ch-strip b')
  const note = $('.qr-ch-note')
  const cells = $('.qr-ch-outcome strong')
  const head = $('.qr-ch-case .qr-ch-head')
  const current = $('.qr-ch-point[aria-pressed="true"]')
  const point = id => page.getByRole('button', { name: new RegExp('^' + id + ' ') })
  const tap = label => by('button', label).tap()
  await expect(count).toHaveText(['10 / 20', '10 / 20'])
  await choose('原渠道', 'email')
  await expect(count).toHaveText(['7 / 20', '10 / 20'])
  await point('P004').tap()
  await expect(cells).toHaveText(['送达未证实', '无可卖持仓', '送达未证实', '400 股'])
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
          await page.screenshot({ path: join(shots, 'channel-' + colorScheme + '-' + width + '.png') })
        assert.deepEqual(await fits(), [])
        if (width === 390) {
          await tap('看明细')
          await expect($('.qr-ch-detail')).toBeFocused()
          await tap('返回已选计划')
          await expect(point('P004')).toBeFocused()
        }
        await page.getByText(/换个顺序/).tap()
        await page.getByText(/两本连续账/).tap()
        await page.getByText(/查送达/).tap()
        await $('.qr-ch-outcome summary').last().tap()
        await expect($('.qr-ch-equation b')).toHaveText(['+2', '+1', '0', '+3'])
        await expect($('.qr-ch-case')).toContainText('09:30:16 获证')
        await expect($('.qr-ch-outcome').last()).toContainText('这组余额进入下一天')
        assert.deepEqual(await fits(), [])
        await choose('送达后等待', 15)
        await expect(count).toHaveText(['7 / 20', '8 / 20'])
        await expect(page.getByText(/两本连续账/)).toContainText('83.33')
        await choose('送达后等待', 1)
        await expect(current).toContainText('P004')
      }
    }
  }
  await page.setViewportSize({ width: 390, height: 852 })
  await choose('计划方向', 'sell')
  await expect(cells.last()).toHaveText('400 股')
  for (const capital of [100000, 200000, 300000, 1000000]) {
    await choose('虚拟本金', capital)
    for (const wait of [1, 5, 15, 30]) {
      await choose('送达后等待', wait)
      await expect(head).toContainText('P004')
      await expect(cells).toHaveCount(4)
    }
  }
  await tap('三天反例')
  await expect($('.qr-ch-summary .qr-ch-head strong')).toHaveText('净变化 0 份')
  await expect(count).toHaveText(['2 / 3', '2 / 3'])
  await expect(note).toContainText('新增 1 份 · 减少 1 份')
  await current.press('ArrowRight')
  await expect(point('P102')).toBeFocused()
  await expect(cells.last()).toHaveText('100 股')
  await current.press('End')
  await expect(point('P103')).toBeFocused()
  await expect(cells.last()).toHaveText('无可卖持仓')
  await expect(cells.first()).toHaveText('100 股')
  await tap('本机表格')
  await expect(cells).toHaveCount(0)
  const file = (name, content) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(content) })
  const csv = $('input[type=file]')
  const message = $('.qr-ch-message')
  const sample = await Promise.all(
    ['prints', 'plans'].map(async kind =>
      file(kind + '.csv', await readFile(base + 'cohort-' + kind + '.csv')),
    ),
  )
  await csv.setInputFiles(sample)
  await expect(message).toContainText('20 份计划')
  await expect(csv).toHaveValue('')
  await expect(count).toHaveText(['10 / 20', '10 / 20'])
  await csv.setInputFiles([sample[0], file('private-file.csv', 'private-string')])
  await expect(message).not.toContainText('正在核对')
  await expect(count).toHaveCount(0)
  assert.doesNotMatch(await $('main').textContent(), /private-string|private-file|P001/)
  const dates = (await readFile('tests/performance/fixtures/cohort-sessions.txt', 'utf8'))
    .split('\n')
    .slice(1, 26)
  const heads = sample.map(f => f.buffer.toString().split('\n')[0] + '\n')
  const rows = dates.map(
    (day, i) =>
      'S032,P' + (100 + i) + ',1,' + day + ',buy,2050,1900,2200,2050,1500,expiry,10,10,40,41,0',
  )
  await csv.setInputFiles([file('a.csv', heads[1] + rows.join('\n') + '\n'), file('b.csv', heads[0])])
  await expect(message).toContainText('25 份计划')
  await current.press('End')
  await expect(point('P124')).toBeFocused()
  await expect($('.qr-ch-point:visible')).toHaveCount(5)
  await current.press('Home')
  await expect(point('P100')).toBeFocused()
  await expect($('.qr-ch-point:visible')).toHaveCount(20)
  await choose('计划方向', 'sell')
  await expect($('.qr-ch-summary')).toContainText('这个方向没有计划')
  await expect(head).toHaveCount(0)
  await choose('计划方向', 'all')
  await expect(head).toContainText('P100')
  await tap('清除本页')
  await expect(message).toHaveText('已清除。')
  await expect(head).toHaveCount(0)
  // Hold reads until after the operator has cleared or switched the data.
  await page.evaluate(() => {
    const original = File.prototype.arrayBuffer
    window.releaseReads = []
    File.prototype.arrayBuffer = function () {
      return new Promise(resolve => window.releaseReads.push(() => resolve(original.call(this))))
    }
  })
  for (const action of ['清除本页', '三天反例']) {
    await csv.setInputFiles(sample)
    await expect(message).toContainText('正在核对')
    await tap(action)
    await page.evaluate(async () => {
      const read = window.releaseReads.splice(0)
      if (read.length !== 2) throw Error('two delayed files required')
      for (const trigger of read) trigger()
      await new Promise(resolve => setTimeout(resolve, 120))
    })
    if (action === '清除本页') await expect(head).toHaveCount(0)
    else await expect(head).toContainText('P101')
    await expect(message).not.toContainText('20 份计划')
  }
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')))
  await expect($('.qr-channel')).toHaveCount(0)
  if (layout) await page.setContent(text)
  else await page.reload()
  await expect(head).toContainText('P001')
  await expect(count).toHaveText(['10 / 20', '10 / 20'])
  assert.deepEqual(error, [])
  console.log(
    'B-LAG two channels. 20 light/dark layouts, 16 parameter pairs, keyboard, touch, files, stale reads and reset, no external requests',
  )
} finally {
  await browser.close()
}
