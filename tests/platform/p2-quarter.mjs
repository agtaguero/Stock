// Test only the sealed output. All input files are constructed from anonymous fixtures.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium, expect } from '@playwright/test'

const base = 'docs/evidence/p2/'
const url = pathToFileURL(resolve(base + 'quarter.html')).href
const text = await readFile(base + 'quarter.html', 'utf8')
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
const trial = JSON.parse(await readFile(base + 'quarter.json', 'utf8'))
const header = (await readFile(base + 'quarter-accounts.csv', 'utf8')).split('\n')[0]
const costs = (await readFile(base + 'quarter-costs.csv', 'utf8')).replaceAll('2026Q4', '2025Q4')
const days = (await readFile('tests/performance/fixtures/cohort-sessions.txt', 'utf8'))
  .split('\n')
  .filter(d => d.startsWith('2025-1'))
const fake = [
  header,
  ...['ME', 'BASE'].flatMap((book, b) => [
    '2025Q4,OPEN,' + book + ',200000,,,,',
    ...days.map((d, i) =>
      [
        '2025Q4',
        d,
        book,
        200000 + ((i * 2) % 5) * 125 + (!b && i === days.length - 1 ? 1234.56 : 0),
        12000,
        0.32,
        2,
        1,
      ].join(','),
    ),
  ]),
].join('\n')
const billed =
  costs
    .trim()
    .split('\n')
    .map((line, i) => (i ? line + [null, 100, 70, 5, 25, 900][i] : line))
    .join('\n') + '\n2025Q4,X002,2,model,90\n2025Q4,X002,2,model,90'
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
  const signed = n =>
    n === null
      ? '—'
      : (n < 0 ? '−' : n > 0 ? '+' : '') +
        (Math.abs(n) / 100).toLocaleString('zh-CN', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })
  const report = async label => {
    const problems = await page.evaluate(() => {
      const found = []
      const width = document.documentElement.clientWidth
      if (document.documentElement.scrollWidth > width + 1) found.push('page')
      for (const node of document.querySelectorAll(
        'button,select,summary,.qr-pair,.qr-note,.qr-head,.qr-controls,canvas,.qr-more,.qr-point,input,code',
      )) {
        const rect = node.getBoundingClientRect()
        if (!rect.width || !rect.height) continue
        const tag = node.tagName + ':' + node.className
        if (rect.left < -1 || rect.right > width + 1 || node.scrollWidth > node.clientWidth + 2)
          found.push('overflow ' + tag)
        if (node.matches('button,select,summary') && (rect.width < 43.95 || rect.height < 43.95))
          found.push('tap ' + tag)
      }
      return [...new Set(found)]
    })
    assert.deepEqual(problems, [], label + ' ' + problems)
  }
  const inMemory = process.argv[2] === '--layout'
  assert.ok(!inMemory || !process.env.GITHUB_ACTIONS)
  if (inMemory) await page.setContent(text)
  else await page.goto(url)
  await expect($('.qr-root')).toBeVisible()
  const storage = () =>
    inMemory
      ? 'opaque origin'
      : page.evaluate(() => JSON.stringify([window.localStorage, window.sessionStorage]))
  const before = await storage()
  const slider = by('slider', '季度收盘位置')
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme })
    for (const width of [320, 390, 768, 1024, 1366]) {
      await page.setViewportSize({ width, height: width === 1366 ? 980 : 860 })
      await expect($('.qr-outcome')).toContainText('24 / 31')
      await expect($('.qr-outcome')).toContainText('2026-10-26')
      await expect($('.qr-line[data-book="ME"]')).toBeDisabled()
      await page.evaluate(() => document.fonts.ready)
      await report(scheme + width)
      if (shots && (width === 1366 || width === 390)) {
        await page.screenshot({ path: join(shots, 'quarter-' + scheme + '-' + width + '.png') })
      }
    }
  }
  await press('买前仓位检查')
  const policy = k => $('.qr-cap-option[data-policy="' + k + '"]')
  await expect(policy('trim')).toHaveAttribute('aria-pressed', 'true')
  await expect($('.qr-point')).toContainText('原可买 1500 股，检查后 600 股')
  await expect($('.qr-net')).toHaveCount(0)
  for (const [k, peak, share] of [
    ['keep', '54.29%', 1500],
    ['block', '28.84%', 0],
    ['upper', '30.34%', 200],
    ['trim', '34.35%', 600],
  ]) {
    await policy(k).tap()
    await expect(policy(k)).toContainText(peak)
    await expect($('.qr-mark')).toContainText('2026-10-20')
    await expect($('.qr-point')).toContainText('检查后 ' + share + ' 股')
  }
  await choose('买卖计划', 'buys')
  await policy('block').tap()
  await press('首次收盘超限')
  await expect($('.qr-point')).toContainText('35.00399%，超过上限 8.0460 元')
  await expect($('.qr-mark')).toContainText('2026-12-10 · 无计划')
  await expect(policy('block')).toContainText('>35.00%')
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme })
    for (const width of [320, 390, 768, 1024, 1366]) {
      await page.setViewportSize({ width, height: width === 1366 ? 980 : 860 })
      await report('cap-' + scheme + width)
      if (shots && ((scheme === 'light' && width === 390) || (scheme === 'dark' && width === 1366))) {
        await $('.qr-results').evaluate(el => el.scrollIntoView({ block: 'start' }))
        await page.screenshot({ path: join(shots, 'cap-' + scheme + '-' + width + '.png') })
      }
    }
  }
  await slider.press('Home')
  await policy('keep').tap()
  await expect($('.qr-mark')).toContainText('期初')
  await choose('买卖计划', 'sells')
  await choose('提醒后等待', '0')
  await expect(by('combobox', '接收渠道')).toHaveCount(0)
  await expect($('.qr-controls .qr-choice[hidden]')).toBeHidden()
  await choose('提醒后等待', '15')
  await choose('接收渠道', 'email')
  await choose('检查本金', '1000000')
  await slider.press('Home')
  await slider.press('ArrowRight')
  await expect($('.qr-mark')).toContainText('原队未委托')
  await press('返回季度账本')
  await expect($('.qr-cap-option')).toHaveCount(0)
  await expect($('.qr-outcome')).toContainText('24 / 31')
  for (const item of trial.trials) {
    await choose('期初本金', item.capital)
    for (const via of ['both', 'phone', 'email']) {
      await choose('延迟路径', via)
      for (const run of item.runs.filter(r => !r.wait || r.mode === via)) {
        const key = run.book + (run.wait || '')
        const row = $('.qr-line[data-book="' + key + '"]')
        const values = await row.locator('.qr-pair b').allTextContents()
        assert.equal(values.length, 7)
        assert.equal(values[0], signed(run.summary.pnl))
        assert.equal(values[4], run.summary.covered + ' / ' + run.summary.plans)
        assert.equal(values[5], signed(run.relative.gap))
        assert.equal(values[6], signed(run.relative.increment))
      }
    }
  }
  await choose('期初本金', 200000)
  await choose('延迟路径', 'phone')
  await expect($('.qr-net')).toContainText('−2,656.38')
  await expect($('.qr-receipts')).toContainText('24 / 31')
  await expect($('.qr-receipts')).toContainText('21 / 31')
  await choose('延迟路径', 'both')
  await $('.qr-line[data-book="B30"]').tap()
  await expect($('.qr-outcome')).toContainText('54.29%')
  await expect($('.qr-mark')).toContainText('2026-10-20')
  await expect($('.qr-point')).toContainText('买入计划')
  await expect($('.qr-point')).toContainText('撤销')
  await expect($('.qr-point')).toContainText('计划截止')
  await choose('延迟路径', 'phone')
  await expect(by('combobox', '复盘账户')).toHaveValue('B30')
  await choose('延迟路径', 'both')
  await expect(by('combobox', '复盘账户')).toHaveValue('B30')
  await slider.press('Home')
  await expect($('.qr-mark')).toContainText('期初')
  await slider.press('ArrowRight')
  await expect($('.qr-mark')).toContainText('2026-10-08')
  await expect($('.qr-point')).toContainText('手机09:30:07 送达、09:30:25 获证')
  await expect($('.qr-point')).toContainText('邮件09:30:30 送达、09:30:55 获证')
  await expect($('.qr-point')).toContainText('手机起算 10:00:07')
  await press('后一天')
  await expect($('.qr-mark')).toContainText('2026-10-09')
  await slider.press('End')
  await expect($('.qr-mark')).toContainText('2026-12-31')
  await $('.qr-canvas').tap({ position: { x: 10, y: 10 } })
  assert.ok(Number(await slider.inputValue()) < 3)
  await choose('复盘账户', 'B')
  await expect($('.qr-net')).toContainText('−1,469.74')
  await page.setViewportSize({ width: 390, height: 840 })
  await page.emulateMedia({ colorScheme: 'light' })
  await page.evaluate(() => document.querySelector('.qr-top').scrollIntoView({ block: 'start' }))
  if (shots) await page.screenshot({ path: join(shots, 'quarter-b-390.png') })

  // No screenshots beyond this point, even with synthetic private amounts.
  await press('用本机记录')
  await expect(by('button', '买前仓位检查')).toHaveCount(0)
  await expect($('.qr-cap-option')).toHaveCount(0)
  await expect($('.qr-line')).toHaveCount(0)
  await expect($('.qr-receipts')).toHaveCount(0)
  await upload(0, fake)
  await expect($('.qr-line')).toHaveCount(2)
  await expect($('.qr-outcome')).toContainText('本人自记')
  await expect($('.qr-net')).toHaveCount(0)
  await expect($('.qr-receipts')).toContainText('均留空')
  const register = page.getByLabel('基准事先登记日期')
  await register.fill('2025-10-01')
  const ticks = $('.qr-check input')
  await ticks.nth(0).check()
  await ticks.nth(1).check()
  await upload(1, billed)
  await expect($('.qr-import')).toContainText('已更正 1 项，忽略重复 1 行')
  await ticks.nth(2).check()
  await expect($('.qr-net')).toHaveCount(0)
  await register.fill('2025-09-30')
  await expect($('.qr-net')).toContainText('+1,014.56')
  await expect($('.qr-costs')).toContainText('220.00')
  await expect($('.qr-costs')).toContainText('900.00')
  await $('summary').first().tap()
  await report('local mobile')
  assert.equal(await page.evaluate(() => document.body.innerText.includes('hidden-784271')), false)
  await upload(1, billed + '\n2025Q4,X002,2,model,50')
  await expect($('.qr-notice')).toContainText('冲突')
  await expect($('.qr-net')).toHaveCount(0)
  await expect($('.qr-costs')).not.toContainText('900.00')
  await upload(
    0,
    fake
      .split('\n')
      .filter((_, i) => i !== 20)
      .join('\n'),
  )
  await expect($('.qr-warning')).toContainText('完整日结')
  await expect(register).toHaveValue('')
  await expect(ticks.first()).not.toBeChecked()
  await upload(0, fake.replace('ME,200000', 'NOT_VALID,200000'))
  await expect($('.qr-notice')).toContainText('账户代号')
  await expect($('.qr-line')).toHaveCount(0)
  await upload(0, fake)
  await expect($('.qr-line')).toHaveCount(2)
  await press('清空记录')
  await expect($('.qr-line')).toHaveCount(0)
  await upload(0, fake)
  await expect($('.qr-line')).toHaveCount(2)
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await expect($('.qr-line')).toHaveCount(0)
  // A late file completion may not overwrite the currently selected page.
  await page.evaluate(() => {
    const original = File.prototype.arrayBuffer
    File.prototype.arrayBuffer = async function () {
      await new Promise(r => setTimeout(r, 300))
      return original.call(this)
    }
  })
  await upload(0, fake)
  await press('清除并看演练')
  await page.waitForTimeout(450)
  await expect($('.qr-line')).toHaveCount(10)
  await expect($('.qr-line[data-book="ME"]')).toBeDisabled()
  assert.equal(await storage(), before)
  assert.deepEqual(error, [])
  console.log(
    'Q-LAG / 1 · 68 independent paths, two themes, 5 widths, private files, loss of evidence, cleanup and late read OK',
  )
} finally {
  await browser.close()
}
