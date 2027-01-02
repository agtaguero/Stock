// Run only on the extracted, checksum-verified exercise ZIP. Use real local URLs
// and actual downloaded files so a stale relative link cannot pass by inspection.
import { chromium, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

assert.equal(process.argv.length, 3)
const dir = resolve(process.argv[2])
const index = pathToFileURL(join(dir, '00-START.html')).href
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_BIN,
  headless: true,
  args: [
    '--disable-gpu',
    '--disable-background-networking',
    '--num-raster-threads=1',
    '--renderer-process-limit=1',
  ],
})
try {
  const errors = []
  const source = await readdir(join(dir, 'examples'))
  assert.equal(source.length, 32)
  const verified = new Map()
  const sample = n => {
    const names = source.filter(f => f.startsWith(String(n) + '-'))
    assert.equal(names.length, 1)
    const value = verified.get(names[0])
    assert.ok(value)
    return value
  }
  for (const [width, mode] of [
    [1366, 'light'],
    [390, 'dark'],
  ]) {
    const page = await browser.newPage({
      acceptDownloads: true,
      locale: 'zh-CN',
      offline: true,
      serviceWorkers: 'block',
      hasTouch: true,
      viewport: { width, height: 920 },
      colorScheme: mode,
    })
    const allow = new Set([index])
    page.setDefaultTimeout(10000)
    const by = (role, name) => page.getByRole(role, { name, exact: true })
    const tap = name => by('button', name).tap()
    const $ = sel => page.locator(sel)
    page.on('request', req => {
      if (!allow.has(req.url()) || (!req.url().endsWith('.csv') && req.resourceType() !== 'document'))
        errors.push(req.resourceType())
    })
    page.on('pageerror', e => errors.push(e.message))
    for (const evt of ['popup', 'dialog', 'websocket']) page.on(evt, () => errors.push(evt))
    let expectingDownload = false
    page.on('download', () => {
      if (!expectingDownload) errors.push('unexpected download')
    })
    await page.goto(index)
    const go = async name => {
      const expected = new URL(name, index).href
      allow.add(expected)
      await $('a[href="' + name + '"]').tap()
      await expect(page).toHaveURL(expected)
    }
    const back = async () => {
      await page.goBack()
      await expect(page).toHaveURL(index)
      await expect($('a.item')).toHaveCount(18)
    }
    if (width === 1366) {
      for (const id of ['samples', 'blanks']) {
        const details = $('#' + id)
        if (!(await details.evaluate(el => el.open))) await details.locator('summary').tap()
      }
      // Retain the file data after the desktop context is closed.
      for (const name of source) {
        assert.match(name, /^[A-Za-z0-9._-]+\.csv$/)
        allow.add(new URL('examples/' + name, index).href)
        const item = $('a[download][href="examples/' + name + '"]')
        await expect(item).toHaveCount(1)
        expectingDownload = true
        const [download] = await Promise.all([page.waitForEvent('download'), item.click()])
        expectingDownload = false
        assert.equal(await download.failure(), null)
        assert.equal(download.suggestedFilename(), name)
        const buffer = await readFile(await download.path())
        const original = await readFile(join(dir, 'examples', name))
        assert.ok(buffer.length > 0 && buffer.equals(original), name)
        verified.set(name, { name, mimeType: 'text/csv', buffer })
      }
      console.log('downloads verified:', verified.size)
    }
    assert.equal(verified.size, 32)
    await go('Stock-P2-channel-paths.html')
    await tap('看后决定')
    await expect($('.qr-pa-choice')).toContainText('P001')
    await tap('用本人记录')
    await $('input[type=file]').setInputFiles([26, 12, 23, 13].map(sample))
    await expect($('.qr-ch-strip b')).toHaveText(['16 / 20', '6 / 20'])
    await tap('查看决定表文本')
    await expect($('textarea:visible')).toHaveValue(sample(26).buffer.toString('utf8'))
    // Reconcile a changed aggregate against the four files recovered from the ZIP.
    // Only P001's three totals may change. Neither time nor price of a fill is exported.
    const original = sample(26).buffer.toString('utf8')
    const saved = 'S019,P001,1,2027-01-04,buy,phone,order,71,760,500,300,610200,509'
    const changed = 'S019,P001,1,2027-01-04,buy,phone,order,71,760,500,299,608264,510'
    assert.equal(original.split(saved).length, 2)
    const revised = original.replace(saved, changed)
    await tap('填写或更改此条')
    await tap('逐笔填成交')
    const field = label => by('textbox', label)
    const fill = async (n, time, shares, price) => {
      const prefix = '第 ' + n + ' 笔成交'
      await field(prefix + '时间').fill(time)
      await field(prefix + '股数').fill(shares)
      await field(prefix + '单价（元）').fill(price)
    }
    await field('整单交易费（元）').fill('5.10')
    await fill(1, '093130', '100', '20.31')
    await tap('添加一笔')
    await fill(2, '09:33:05', '199', '20.36')
    await tap('核对逐笔汇总')
    const review = by('group', '待确认的逐笔汇总')
    await expect(review).toContainText('6,082.64 元')
    await expect(review).toContainText('部分成交')
    await expect($('textarea:visible')).toHaveCount(0)
    await tap('确认汇总并记入本页')
    await tap('查看决定表文本')
    await expect($('textarea:visible')).toHaveValue(revised)
    await tap('清除本页')
    await expect($('.qr-pa-choice')).toHaveCount(0)
    await expect($('.qr-pf-row, textarea:visible')).toHaveCount(0)
    // Re-import the same bytes that were downloaded, without rereading the source tree.
    await $('input[type=file]').setInputFiles([13, 23, 12, 26].map(sample))
    await tap('查看决定表文本')
    await expect($('textarea:visible')).toHaveValue(original)
    await tap('清除本页')
    await expect($('.qr-pa-choice')).toHaveCount(0)
    await back()
    await go('Stock-P2-background.html')
    await tap('回执配对')
    await expect(by('combobox', '预设顺序 · 共 24 种').locator('option')).toHaveCount(24)
    await expect($('.qr-bg-state')).toHaveText(['已证实送达', '尚无记录'])
    await expect($('.qr-pair-row b')).toHaveText(['20.45', '20.36', '20.48', '已失效'])
    await tap('第 75 秒齐')
    await expect($('.qr-pair-row b')).toHaveText(['20.36', '20.36', '20.48', '已失效'])
    await tap('上一份')
    await expect($('.qr-pair-row b')).toHaveText(Array(4).fill('未证实'))
    await tap('邮件重试')
    const states = $('.qr-bg-state')
    const quotes = $('.qr-pair-row b')
    await expect(states).toHaveText(['已送达，不重复', '按时送达'])
    await expect(quotes.first()).toHaveText('20.45')
    await tap('晚一秒')
    await expect(quotes.first()).toHaveText('20.36')
    await by('combobox', '重试时的环境').selectOption('pending')
    await expect(quotes.first()).toHaveText('未证实')
    await by('combobox', '重试时的环境').selectOption('synced')
    await expect($('.qr-bg-result')).toContainText('仅重试邮件')
    await tap('第 955 秒')
    await expect(states).toHaveText(['已送达，不重复', '按时送达'])
    await tap('第 956 秒')
    await expect(states).toHaveText(['已送达，不重复', '迟到，只记历史'])
    await expect(quotes).toHaveText(Array(4).fill('已迟到'))
    await by('combobox', '延迟对照依据').selectOption('both')
    await expect(quotes.first()).toHaveText('20.30')
    console.log(mode, width, 'ZIP P001 one-row change + original restored + phone once + mail 955/956')
    await back()
    await go('Stock-P2-cloud-trial.html')
    await tap('缓存用量')
    for (const [key, value] of [
      ['openai', '1,032'],
      ['deepseek', '1,204'],
      ['qwen', '1,130'],
    ]) {
      await by('combobox', '数字来源').selectOption('full')
      await by('combobox', '核对接口').selectOption(key)
      await expect($('.qr-meter-view')).toContainText(value)
    }
    await back()
    await go('Stock-P1.9-performance.html')
    await page.getByLabel('第二轮').check()
    await page.getByLabel('页内构造').check()
    await $('#metric').selectOption('p95')
    await expect($('#speed')).toContainText('45.60')
    await expect($('#speed')).toContainText('1219.10')
    await back()
    assert.deepEqual(errors, [])
    await page.close()
    console.log(
      mode,
      width,
      'local guide + actions + paired receipts + 3 meters + performance round 2. No external requests.',
    )
  }
} finally {
  await browser.close()
}
