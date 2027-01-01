// Disconnected review of cloud trial statements, day cutoffs and local file replacement.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium, expect } from '@playwright/test'

const base = 'docs/evidence/p2/'
const url = pathToFileURL(resolve(base + 'cloud-trial.html')).href
const text = await readFile(base + 'cloud-trial.html', 'utf8')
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
          'main,.qr-tr-root,.qr-tr-grid,.qr-tr-cell,.qr-tr-status,.qr-tr-day,.qr-tr-fields,.qr-tr-actions,.qr-tr-head,select,.qr-meter,.qr-meter-sample,.qr-meter-view,.qr-meter-result',
        ),
      ]
        .filter(n => n.scrollWidth > n.clientWidth + 1)
        .map(n => [n.className, n.scrollWidth, n.clientWidth]),
    )
  const layout = process.argv[2] === '--layout'
  assert.ok(!layout || !process.env.GITHUB_ACTIONS)
  if (layout) await page.setContent(text)
  else await page.goto(url)
  const main = $('.qr-tr-output'),
    note = $('.qr-tr-message')
  const csv = await readFile(base + 'cloud-trial.csv')
  const input = $('input[type=file]')
  const upload = buffer =>
    input.setInputFiles({ name: 'private-name.csv', mimeType: 'text/csv', buffer })
  const widths = [320, 375, 390, 426, 550, 690, 768, 960, 1024, 1366]
  const states = {
    desk: '应暂停',
    closed: '可交人工复核',
    server: '后台许可未通过',
    pending: '另有 1 天费用未知',
    unverified: '缺周变化凭据',
    gap: '缺 1 天',
    deepseek: '0.23 元',
    qwen: '0.29 元',
    openai: '0.17 元',
  }
  let checks = 0
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    for (const width of widths) {
      await page.setViewportSize({ width, height: width > 900 ? 1050 : 852 })
      await choose('记录来源', 'desk')
      for (const [n, result] of [
        [6, '未满 7 天'],
        [7, '可交人工复核'],
        [8, '可交人工复核'],
        [9, '短期不足'],
        [14, '应暂停'],
      ]) {
        await choose('记录截止日', n)
        await expect(main).toContainText(result)
        await expect($('.qr-tr-day')).toHaveCount(n)
        checks++
      }
      const failed = main.locator('summary').filter({ hasText: '01-12' })
      await failed.tap()
      await expect(failed.locator('..')).toHaveAttribute('open', '')
      await expect(failed.locator('..')).toContainText('3 − 4')
      if (shots && [390, 1366].includes(width)) {
        await page.evaluate(() => window.scrollTo(0, 0))
        await page.screenshot({ path: join(shots, 'trial-' + colorScheme + '-' + width + '.png') })
      }
      await page.getByText('如何准备本人的数字表').tap()
      assert.deepEqual(await fits(), [])
      await page.getByText('如何准备本人的数字表').tap()
      for (const [name, result] of Object.entries(states)) {
        await choose('记录来源', name)
        await expect(main).toContainText(result)
        assert.deepEqual(await fits(), [])
        checks++
      }
      await upload(csv)
      await expect(main).toContainText('本人自记 · 未验真')
      await expect(main).toContainText('35 次请求')
      await expect($('body')).not.toContainText('private-name')
      await by('button', '清除本表').tap()
      await expect(main).toBeEmpty()
      assert.deepEqual(await fits(), [])
    }
  }
  await upload(Buffer.from('secret,=danger'))
  await expect(note).toContainText('模板')
  await expect(main).toBeEmpty()
  await expect($('body')).not.toContainText('secret')
  await upload(Buffer.alloc(16385))
  await expect(note).toContainText('16 KiB')
  await expect(main).toBeEmpty()
  await page.evaluate(size => {
    const read = File.prototype.arrayBuffer
    File.prototype.arrayBuffer = function () {
      if (this.size !== size) return read.call(this)
      return new Promise(ok => {
        window.releaseTrial = () => ok(read.call(this))
      })
    }
  }, csv.length)
  for (const end of ['switch', 'clear', 'replace']) {
    await upload(csv)
    await expect(note).toContainText('正在本机核对')
    if (end === 'switch') await choose('记录来源', 'closed')
    else if (end === 'clear') await by('button', '清除本表').tap()
    else await upload(Buffer.from('bad'))
    await page.evaluate(async () => {
      window.releaseTrial()
      await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
    })
    if (end === 'switch') await expect(main).toContainText('同机关窗')
    else await expect(main).toBeEmpty()
    await expect(main).not.toContainText('本人自记')
  }
  await by('button', '缓存用量').tap()
  const report = $('.qr-meter-view'),
    notice = $('.qr-meter .qr-tr-message')
  const take = buffer =>
    input.setInputFiles({ name: 'not-public.json', mimeType: 'application/json', buffer })
  let count = 0
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    for (const width of widths) {
      await page.setViewportSize({ width, height: width > 900 ? 1050 : 920 })
      for (const [p, full, partial] of [
        ['openai', '1,032', '普通输入仍待核'],
        ['deepseek', '1,204', '不能从未命中数推断写入'],
        ['qwen', '1,130', '普通输入仍待核'],
      ]) {
        await choose('数字来源', 'full')
        await choose('核对接口', p)
        await expect(report).toContainText(full)
        if (shots && p === 'openai' && [390, 1366].includes(width)) {
          await page.evaluate(() => window.scrollTo(0, 0))
          await page.screenshot({ path: join(shots, 'meter-' + colorScheme + '-' + width + '.png') })
        }
        await page.getByText('查看合成字段').tap()
        await expect($('.qr-meter-sample')).toContainText('total_tokens')
        assert.deepEqual(await fits(), [])
        await choose('数字来源', 'partial')
        await expect(report).toContainText(partial)
        await choose('数字来源', 'conflict')
        await expect(report).toContainText('缓存分项不符')
        assert.deepEqual(await fits(), [])
        count += 3
      }
      await take(Buffer.from('{"prompt_tokens":98,"completion_tokens":29,"total_tokens":127}'))
      await expect(report).toContainText('共 127 个 Token')
      await expect($('body')).not.toContainText('not-public')
      await by('button', '清除数字').tap()
      await expect(report).toBeEmpty()
    }
  }
  const own = Buffer.from('{"prompt_tokens":21,"completion_tokens":11,"total_tokens":32}')
  for (const raw of [
    Buffer.of(255),
    Buffer.from('{"text":"PRIVATE SAMPLE"}'),
    Buffer.from('{"usage":{"total_tokens":0}}'),
    Buffer.from('{"prompt_tokens":7,"prompt_tokens":7,"completion_tokens":2,"total_tokens":9}'),
  ]) {
    await take(raw)
    await expect(report).toContainText('格式或字段不符')
    await expect($('body')).not.toContainText('PRIVATE SAMPLE')
  }
  await take(Buffer.alloc(4097, 32))
  await expect(notice).toContainText('不超过 4 KiB')
  await expect(report).toBeEmpty()
  await page.evaluate(length => {
    const read = File.prototype.arrayBuffer
    File.prototype.arrayBuffer = function () {
      if (this.size !== length) return read.call(this)
      return new Promise(ok => {
        window.unblockMeter = () => ok(read.call(this))
      })
    }
  }, own.length)
  for (const op of ['switch', 'clear', 'replace', 'example', 'close']) {
    await choose('核对接口', 'qwen')
    await take(own)
    await expect(notice).toContainText('正在本机核对数字')
    if (op === 'switch') await choose('核对接口', 'openai')
    if (op === 'clear') await by('button', '清除数字').tap()
    if (op === 'replace')
      await take(Buffer.from('{"prompt_tokens":2,"completion_tokens":1,"total_tokens":3}'))
    if (op === 'example') await choose('数字来源', 'full')
    if (op === 'close') {
      await by('button', '首批试运行').tap()
      await expect(report).toHaveCount(0)
      await by('button', '缓存用量').tap()
    }
    await page.evaluate(async () => {
      window.unblockMeter()
      await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
    })
    await expect(report).not.toContainText('共 32 个 Token')
    if (op === 'example') await expect(report).toContainText('6,375')
    else if (op === 'replace') await expect(report).toContainText('共 3 个 Token')
    else if (op === 'close') await expect(report).toContainText('8,370')
    else await expect(report).toBeEmpty()
  }
  assert.equal(count, 180)
  console.log('Cloud usage detail', { checks: count, late: 5, direct: !layout })
  await page.reload()
  if (layout) await page.setContent(text)
  await expect(main).toContainText('合成记录')
  assert.deepEqual(error, [])
  console.log('Cloud trial', {
    checks,
    widths: widths.length,
    themes: 2,
    localFile: !layout,
    staleReads: 3,
    network: 0,
  })
} finally {
  await browser.close()
}
