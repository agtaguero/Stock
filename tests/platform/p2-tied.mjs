// Disconnected review of the fixed B40 exercise and the public score template.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium, expect } from '@playwright/test'

const base = 'docs/evidence/p2/'
const url = pathToFileURL(resolve(base + 'tied-sample.html')).href
const text = await readFile(base + 'tied-sample.html', 'utf8')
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
          'main,.qr-tie-root,.qr-tie-result,.qr-tie-strip,.qr-tie-form,.qr-tie-fields,.qr-tie-browse,.qr-tie-checks,.qr-tie-stats,.qr-tie-stat,.qr-tie-detail,.qr-tie-move,.qr-tie-compare,.qr-tie-labels,.qr-tie-actions',
        ),
      ]
        .filter(n => n.scrollWidth > n.clientWidth + 1)
        .map(n => [n.className, n.scrollWidth, n.clientWidth]),
    )
  const layout = process.argv[2] === '--layout'
  assert.ok(!layout || !process.env.GITHUB_ACTIONS)
  if (layout) await page.setContent(text)
  else await page.goto(url)
  const main = $('.qr-tie-stats')
  const detail = $('.qr-tie-detail')
  const note = $('.qr-tie-status')
  const proof = $('.qr-tie-proof')
  const sample = await readFile(base + 'tied-sample.csv')
  const input = $('input[type=file]')
  const upload = buffer =>
    input.setInputFiles({ name: 'private-name.csv', mimeType: 'text/csv', buffer })
  const widths = [320, 375, 390, 450, 556, 612, 680, 720, 768, 826, 1024, 1366]
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    for (const width of widths) {
      await page.setViewportSize({ width, height: width > 900 ? 1050 : 852 })
      await choose('截止时刻', 0)
      await choose('合成通道', 0)
      await page.evaluate(() => window.scrollTo(0, 0))
      await expect(main).toContainText('40 / 50 只')
      await expect(detail).toContainText('TEST040')
      assert.deepEqual(await fits(), [])
      if (shots && [390, 1366].includes(width))
        await page.screenshot({ path: join(shots, 'tie-' + colorScheme + '-' + width + '.png') })
      await by('button', '下一名').tap()
      await expect(detail).toContainText('TEST041　未入选')
      await choose('截止时刻', 1)
      await expect(detail).toContainText('TEST041　入选')
      await expect(main).toContainText('1 / 249')
      await choose('截止时刻', 2)
      await choose('合成通道', 2)
      await choose('回执情景', 'late')
      await expect(proof).toContainText('迟交')
      await expect(proof).toContainText('不采纳')
      await page.getByText('查看 40 项匿名题面', { exact: true }).tap()
      await expect($('.qr-tie-above')).toHaveCount(2)
      await expect($('.qr-tie-labels')).not.toContainText('TEST')
      await $('.qr-tie-change summary').first().tap()
      assert.deepEqual(await fits(), [])
    }
  }
  const cases = [
    'clean',
    'order',
    'model',
    'cut',
    'wrong',
    'usage',
    'outside',
    'duplicate',
    'batch',
    'none',
    'late',
  ]
  for (const t of [0, 1, 2]) {
    await choose('截止时刻', t)
    for (const p of [0, 1, 2]) {
      await choose('合成通道', p)
      for (const k of cases) {
        await choose('回执情景', k)
        await expect(proof).toContainText(k === 'clean' || k === 'order' ? '通过复核' : '不采纳')
        await expect(proof).toContainText(
          ['none', 'usage', 'cut', 'model'].includes(k) ? '用量待核' : '合成用量',
        )
      }
    }
  }
  await choose('打乱行序与换号', 31)
  await expect(by('combobox', '回执情景')).toHaveCount(0)
  await choose('样本', 'local')
  await expect(main).toHaveCount(0)
  await upload(sample)
  await expect(main).toContainText('1 / 249')
  await expect(input).toHaveValue('')
  await expect($('main')).not.toContainText('private-name')
  await expect($('main')).not.toContainText('OpenAI')
  await expect(proof).toHaveCount(0)
  await choose('入选上限', 1)
  await expect(detail).toContainText('L240')
  await page.getByLabel('本机表截止时刻').fill('15:20:01')
  await expect(detail).toContainText('L001')
  await choose('入选上限', 250)
  await page.getByText('七列表头和填写说明').tap()
  for (const width of widths) {
    await page.setViewportSize({ width, height: 852 })
    assert.deepEqual(await fits(), [])
  }
  await upload(Buffer.from('bad,=5,private-name'))
  await expect(main).toHaveCount(0)
  await expect(note).toContainText('表头')
  await expect($('main')).not.toContainText('private-name')
  await upload(sample)
  await expect(main).toHaveCount(1)
  await upload(Buffer.alloc(128 * 1024 + 1))
  await expect(note).toContainText('128 KiB')
  await expect(main).toHaveCount(0)
  await upload(sample)
  await by('button', '清除本表').tap()
  await expect(main).toHaveCount(0)
  await page.evaluate(size => {
    const read = File.prototype.arrayBuffer
    File.prototype.arrayBuffer = function () {
      if (this.size !== size) return read.call(this)
      return new Promise(ok => {
        window.releaseTied = () => ok(read.call(this))
      })
    }
  }, sample.length)
  for (const end of ['clear', 'switch', 'replace']) {
    await upload(sample)
    await expect(note).toContainText('正在读取')
    if (end === 'switch') {
      await choose('样本', 'demo')
      await choose('样本', 'local')
    } else if (end === 'clear') await by('button', '清除本表').tap()
    else await upload(Buffer.from('bad'))
    await page.evaluate(async () => {
      window.releaseTied()
      await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
    })
    await expect(main).toHaveCount(0)
  }
  await page.reload()
  if (layout) await page.setContent(text)
  await expect(detail).toContainText('TEST040')
  assert.deepEqual(error, [])
  console.log('B40', {
    localFile: !layout,
    widths: widths.length,
    themes: 2,
    checks: 99,
    replacedReads: 3,
    network: 0,
  })
} finally {
  await browser.close()
}
