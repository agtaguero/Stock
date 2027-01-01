// Inspect only the single-file synthetic portfolio. No network or user files.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium, expect } from '@playwright/test'

const base = 'docs/evidence/p2/'
const url = pathToFileURL(resolve(base + 'shared-book.html')).href
const text = await readFile(base + 'shared-book.html', 'utf8')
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
  const trial = JSON.parse(await readFile(base + 'shared-checks.json', 'utf8'))
  const fits = () =>
    page.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll(
          'main, table, .qr-pair, .qr-sb-root, .qr-sb-transaction,.qr-sb-controls,.qr-sb-result,.qr-sb-balance',
        ),
      ]
        .filter(n => n.scrollWidth > n.clientWidth + 1)
        .map(n => [n.className, n.scrollWidth, n.clientWidth]),
    )
  const layout = process.argv[2] === '--layout'
  assert.ok(!layout || !process.env.GITHUB_ACTIONS)
  if (layout) await page.setContent(text)
  else await page.goto(url)
  const step = by('slider', '事件进度')
  const title = $('.qr-sb-title')
  const free = $('.qr-sb-sum b').first()
  const gap = $('.qr-sb-result b').last()
  await expect(title).toHaveText('B1 买入乙 · 可用现金不足')
  await expect(free).toHaveText('10,410.83')
  await expect(gap).toHaveText('+310.93')
  await expect($('.qr-sb-reason')).toContainText('29,299.08')
  await step.press('Home')
  await expect(title).toHaveText('期初持仓')
  await step.press('ArrowRight')
  await expect(title).toHaveText('第 1 笔 · 丙 · 没有有效委托')
  await step.press('ArrowRight')
  await expect(title).toContainText('C1')
  await by('button', '首笔拦截').tap()
  await expect(title).toContainText('B1')
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme })
    for (const width of [320, 390, 768, 1024, 1366]) {
      await page.setViewportSize({ width, height: width > 900 ? 980 : 852 })
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.evaluate(
        () => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok))),
      )
      assert.deepEqual(await fits(), [])
      if (shots && [390, 1366].includes(width))
        await page.screenshot({ path: join(shots, 'shared-' + colorScheme + '-' + width + '.png') })
      assert.ok(
        await $('canvas').evaluate(el =>
          el
            .getContext('2d')
            .getImageData(0, 0, el.width, el.height)
            .data.some(n => n),
        ),
      )
    }
  }
  await page.setViewportSize({ width: 390, height: 852 })
  await by('button', '撤单中成交').tap()
  await expect(title).toHaveText('第 6 笔 · 甲 · 模拟成交')
  await expect($('.qr-sb-reason')).toContainText('等待撤单确认时成交 100 股')
  await by('button', '确认解冻').tap()
  await expect(free).toHaveText('34,956.36')
  await by('button', '下一步').tap()
  await expect(title).toContainText('第 12 笔')
  await by('button', '收盘').tap()
  await expect($('.qr-sb-reason')).toContainText('不能再卖一手')
  await expect(by('button', '下一步')).toBeDisabled()
  await page.getByText('差额来自哪几笔？', { exact: true }).tap()
  await expect($('.qr-sb-delta')).toContainText('+178.90')
  await expect($('.qr-sb-delta')).toContainText('−132.03')
  await page.getByText('全天凭证 · 何时允许申请？', { exact: true }).tap()
  const stamps = by('table', '两路提醒凭证与申请时刻')
  await expect(stamps).toContainText('09:32:40 同秒')
  await expect(stamps).toContainText('失败 / 11')
  await expect(stamps).toContainText('未知')
  assert.deepEqual(await fits(), [])
  await page.getByText('全天凭证 · 何时允许申请？', { exact: true }).tap()
  if (shots) {
    await $('.qr-sb-end').scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(shots, 'shared-close-390.png') })
  }
  await choose('同秒先申请', 'B1')
  await by('button', '首笔拦截').tap()
  await expect(title).toContainText('A1')
  await expect(free).toHaveText('10,700.92')
  await choose('送达后等待', 0)
  await expect(by('combobox', '提醒渠道')).toBeDisabled()
  await expect(by('button', '首笔拦截')).toBeDisabled()
  await choose('送达后等待', 5)
  await expect(by('button', '撤单中成交')).toBeDisabled()
  const checks = await page.evaluate(cases => {
    const select = (key, value) => {
      const e = document.querySelector('select[aria-label="' + key + '"]')
      if (e.disabled) throw Error(key)
      if (e.value !== String(value)) {
        e.value = String(value)
        e.dispatchEvent(new Event('change', { bubbles: true }))
      }
    }
    const money = n =>
      (n < 0 ? '−' : n > 0 ? '+' : '') +
      (Math.abs(n) / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    let count = 0
    for (const pair of cases) {
      select('虚构本金', pair.capital)
      select('送达后等待', pair.minutes)
      if (pair.minutes) select('提醒渠道', pair.via)
      for (const first of ['A1', 'B1']) {
        select('同秒先申请', first)
        const result = [...pair.paths.map(r => money(r.profit)), money(-pair.difference)]
        const displayed = Array.from(document.querySelectorAll('.qr-sb-result b'), b => b.textContent)
        if (JSON.stringify(result) !== JSON.stringify(displayed)) throw Error('end values ' + count)
        if (
          +document.querySelector('input[type=range]').max + 1 !==
          pair.paths[first === 'A1' ? 0 : 1].total
        )
          throw Error('step count')
        if (document.documentElement.scrollWidth > document.documentElement.clientWidth)
          throw Error('overflow')
        count++
      }
    }
    return count
  }, trial.cases)
  assert.equal(checks, 104)
  await page.setViewportSize({ width: 320, height: 780 })
  await page.evaluate(() => document.querySelector('input[type=range]').focus())
  await step.press('End')
  await expect(title).toHaveText('收盘结转')
  assert.deepEqual(await fits(), [])
  await page.reload()
  if (layout) await page.setContent(text)
  await expect(free).toHaveText('10,410.83')
  assert.deepEqual(error, [])
  console.log(
    'B-POOL: 104 cases, 10 layouts, keyboard, touch, cancel, fees and reset, zero external requests',
  )
} finally {
  await browser.close()
}
