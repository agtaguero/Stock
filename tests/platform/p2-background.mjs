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
  let manual = false
  let downloads = 0
  page.on('download', () => {
    if (!manual) error.push('download')
    downloads++
  })
  for (const ev of ['popup', 'dialog']) page.on(ev, () => error.push(ev))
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
          'main, .qr-bg-root, .qr-bg-grid, .qr-bg-fields, .qr-bg-card, .qr-bg-desc, .qr-bg-controls,.qr-bg-event,.qr-bg-result,.qr-bg-nav,.qr-device-event,.qr-device-copy,.qr-device-steps,.qr-sec-line,.qr-sec-item,.qr-sec-control,.qr-sec-steps,.qr-sec-jumps,.qr-pair-track,.qr-pair-advance,.qr-pair-row,.qr-pair-step,.qr-retry-clock,body',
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
      await tab('委托全程').tap()
      await expect(view).toContainText('候选卖一 20.45 元')
      await expect(view).toContainText('成交 700 股，撤销 700 股，待处理 0 股')
      assert.deepEqual(await fits(), [])
      await choose('委托情景', 'late')
      await expect(view).toContainText('两路同秒')
      await expect(view).toContainText('起点 09:31:40')
      await expect(view).toContainText('候选卖一 20.36 元')
      assert.deepEqual(await fits(), [])
      if (shots && ((scheme === 'light' && width === 390) || (scheme === 'dark' && width === 1366))) {
        await tab('委托全程').evaluate(n => n.scrollIntoView({ block: 'start' }))
        await page.screenshot({ path: join(shots, 'order-' + scheme + '-' + width + '.png') })
      }
      await choose('委托情景', 'custom')
      await choose('依据渠道', 'phone')
      await choose('手机获证', 74)
      await expect(view).toContainText('候选卖一 20.45 元')
      await choose('手机获证', 75)
      await expect(view).toContainText('候选卖一 20.36 元')
      await choose('手机获证', 'none')
      await expect(view).toContainText('送达未证实')
      assert.deepEqual(await fits(), [])
      await choose('委托情景', 'refused')
      await expect(view).toContainText('未产生委托')
      await expect(view).not.toContainText('成交 700 股')
      assert.deepEqual(await fits(), [])
      await choose('委托情景', 'link')
      await expect(view).toContainText('首笔已成交')
      await choose('首次重连', 963)
      await expect(status).toHaveText(['B1-F2', 'B1-F2'])
      await choose('手机订阅', 'window')
      await expect(status).toHaveText(['不交接', 'B1-F2'])
      await choose('模拟数量上限', 1300)
      await expect(status).toHaveText(['不交接', 'B1-R1'])
      assert.deepEqual(await fits(), [])
      await tab('收件顺序').tap()
      await expect(status).toHaveText('最新 B1-C1-R2')
      await expect(view).toContainText('尚未获证')
      await expect(view).not.toContainText('700 股')
      await expect(view.locator('.qr-device-event').first()).toContainText('B1-F2历史')
      assert.deepEqual(await fits(), [])
      if (shots && ((scheme === 'light' && width === 390) || (scheme === 'dark' && width === 1366))) {
        await (width < 700 ? view : tab('收件顺序')).evaluate(n => n.scrollIntoView({ block: 'start' }))
        await page.screenshot({ path: join(shots, 'inbox-' + scheme + '-' + width + '.png') })
      }
      await choose('查看渠道', 'email')
      assert.equal(await tab('保存这封测试邮件').count(), 1)
      assert.deepEqual(await fits(), [])
      await choose('收件情景', 'resubscribe')
      await expect(status).toContainText('旧摘要收起')
      assert.equal(await tab('保存这封测试邮件').count(), 0)
      await choose('收件情景', 'lateProof')
      await expect(status).toHaveText('仅保留历史')
      await choose('跳到关键时刻', 1540)
      await expect(status).toHaveText('最新 B1-C1')
      await choose('查看时钟', 'sender')
      await expect(status).toHaveText('仅保留历史')
      await tab('后一秒').press('Enter')
      await expect(view).toContainText('09:55:41')
      assert.deepEqual(await fits(), [])
      await tab('送达还是获证').tap()
      const cursor = by('slider', '额外延迟秒数')
      const answer = view.locator('button.qr-sec-line')
      const when = path => view.locator('[data-delay=' + path + ']')
      const values = row => answer.nth(row).locator('b')
      await expect(cursor).toHaveValue('5')
      await expect(values(0)).toHaveText(['20.45', '20.36', '20.45'])
      await expect(values(1)).toHaveText(['20.36', '20.48', '20.36'])
      await expect(values(2)).toHaveText(['20.48', '无报价', '20.48'])
      await expect(values(3)).toHaveText(['已失效', '已失效', '已失效'])
      await expect(when('arrival')).toContainText('09:31:15 起算')
      await expect(when('proof')).toContainText('09:31:10 起算')
      assert.deepEqual(await fits(), [])
      if (shots && ((scheme === 'light' && width === 390) || (scheme === 'dark' && width === 1366))) {
        await (width < 700 ? view : tab('送达还是获证')).evaluate(n =>
          n.scrollIntoView({ block: 'start' }),
        )
        await page.screenshot({ path: join(shots, 'seconds-' + scheme + '-' + width + '.png') })
      }
      await tab('少 1 秒').tap()
      await expect(values(0)).toHaveText(['20.45', '20.45', '20.45'])
      await tab('获证晚 65 秒').tap()
      await expect(cursor).toHaveValue('65')
      await expect(values(0)).toHaveText(['20.45', '20.36', '20.36'])
      await cursor.press('ArrowLeft')
      await expect(values(0)).toHaveText(['20.45', '20.36', '20.45'])
      await answer.nth(2).tap()
      await tab('获证晚 901 秒').tap()
      await expect(when('proof')).toContainText('无合格报价')
      await tab('到撤销').tap()
      await expect(cursor).toHaveValue('1490')
      await choose('调整哪一路', 'email')
      await expect(cursor).toHaveValue('1460')
      await expect(values(2)).toHaveText(['无报价', '已失效', '已失效'])
      await choose('比较范围', 'both')
      await expect(values(2)).toHaveText(['20.48', '20.48', '20.48'])
      await expect(when('arrival')).toContainText('手机 · 09:45:10 起算')
      assert.deepEqual(await fits(), [])
      await expect(tab('获证晚 901 秒')).toHaveCount(0)
      await tab('邮件重试').tap()
      const firstMail = view.locator('.qr-pair-row b').first()
      await expect(firstMail).toHaveText('20.45')
      await expect(status).toHaveText(['已送达，不重复', '按时送达'])
      await tab('晚一秒').tap()
      await expect(view).toContainText('与 09:31:15 的报价同秒')
      await expect(firstMail).toHaveText('20.36')
      await choose('重试时的环境', 'pending')
      await expect(view).toContainText('这次不重试')
      await expect(firstMail).toHaveText('未证实')
      await choose('重试时的环境', 'synced')
      await expect(view).toContainText('仅重试邮件')
      await choose('邮件已有记录', 'twice')
      await tab('最早重试').tap()
      await expect(view).toContainText('第 3 次交接')
      await expect(by('slider', '检查邮件重试的时刻')).toHaveValue('38')
      await choose('重试时的环境', 'expiry')
      await expect(view).toContainText('投递许可在本秒已经失效')
      assert.deepEqual(await fits(), [])
      await tab('第 955 秒').tap()
      await expect(status).toHaveText(['已送达，不重复', '按时送达'])
      await tab('第 956 秒').tap()
      await expect(status).toHaveText(['已送达，不重复', '迟到，只记历史'])
      await expect(firstMail).toHaveText('已迟到')
      await choose('延迟对照依据', 'both')
      await expect(firstMail).toHaveText('20.30')
      assert.deepEqual(await fits(), [])
      if (shots && ((scheme === 'light' && width === 390) || (scheme === 'dark' && width === 1366))) {
        await (width < 700 ? view : tab('邮件重试')).evaluate(n => n.scrollIntoView({ block: 'start' }))
        await page.screenshot({ path: join(shots, 'mail-' + scheme + '-' + width + '.png') })
      }
      await tab('回执配对').tap()
      const prices = view.locator('.qr-pair-row b')
      const order = by('combobox', '预设顺序 · 共 24 种')
      await expect(order.locator('option')).toHaveCount(24)
      await expect(status).toHaveText(['已证实送达', '尚无记录'])
      await expect(view).toContainText('截至 09:31:14 · 已重启')
      await expect(prices).toHaveText(['20.45', '20.36', '20.48', '已失效'])
      assert.deepEqual(await fits(), [])
      await tab('第 75 秒齐').tap()
      await expect(view).toContainText('起算与 09:31:15 的报价同秒')
      await expect(prices).toHaveText(['20.36', '20.36', '20.48', '已失效'])
      assert.deepEqual(await fits(), [])
      if (shots && ((scheme === 'light' && width === 390) || (scheme === 'dark' && width === 1366))) {
        await (width < 700 ? view : tab('回执配对')).evaluate(n => n.scrollIntoView({ block: 'start' }))
        await page.screenshot({ path: join(shots, 'paired-' + scheme + '-' + width + '.png') })
      }
      await tab('上一份').press('Enter')
      await expect(status).toHaveText(['还缺受理', '还缺证明'])
      await expect(view).not.toContainText('09:30:10')
      await expect(prices).toHaveText(Array(4).fill('未证实'))
      await tab('下一份').tap()
      await choose('等待按哪一路计算', 'email')
      await expect(prices).toHaveText(Array(4).fill('未证实'))
      await tab('下一份').tap()
      await expect(tab('下一份')).toBeDisabled()
      await expect(status).toHaveText(['已证实送达', '已证实送达'])
      await expect(prices).toHaveText(['20.36', '20.48', '无报价', '已失效'])
      await tab('第 74 秒齐').tap()
      await expect(prices.first()).toHaveText('20.45')
      await tab('回到开头').tap()
      await expect(tab('上一份')).toBeDisabled()
      await expect(view).toContainText('截至 09:30:00 · 重启前')
      await order.selectOption('23')
      await $('.qr-pair-step').nth(1).tap()
      await expect(status).toHaveText(['尚无记录', '已证实送达'])
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '130%'
      })
      await tab('第 75 秒齐').tap()
      assert.deepEqual(await fits(), [])
      if (shots && width === 320 && scheme === 'dark') {
        await view.evaluate(n => n.scrollIntoView({ block: 'start' }))
        await page.screenshot({ path: join(shots, 'paired-large-320.png') })
      }
      await tab('邮件重试').tap()
      await choose('邮件已有记录', 'conflict')
      await expect(firstMail).toHaveText('未证实')
      await expect(view).toContainText('需要人工核对')
      await expect(tab('最早重试')).toBeDisabled()
      assert.deepEqual(await fits(), [])
      await page.evaluate(() => {
        document.documentElement.style.fontSize = ''
      })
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
  await tab('委托全程').press('Enter')
  const order = JSON.parse(await readFile(base + 'order-notices.json', 'utf8'))
  let checked = 0
  for (const d of order.paths) {
    await choose('委托情景', d.name)
    if (d.name === 'refused') {
      await expect(view).toContainText('未产生委托')
      assert.equal(await by('combobox', '依据渠道').count(), 0)
      continue
    }
    for (const [i, kind] of ['phone', 'email', 'both'].entries()) {
      await choose('依据渠道', kind)
      for (const [j, m] of [1, 5, 15, 30].entries()) {
        await choose('送达后等', m)
        const row = d.comparisons[i][j + 1]
        await expect(status).toHaveText(
          row[2] !== null ? '候选卖一 ' + (row[2] / 100).toFixed(2) + ' 元' : row[3],
        )
        const time = n => new Date((34200 + n) * 1000).toISOString().slice(11, 19)
        if (row[0] !== null) await expect(view).toContainText('起点 ' + time(row[0]))
        if (row[1] !== null) await expect(view).toContainText('卖一在 ' + time(row[1]) + ' 可见')
        checked++
      }
    }
  }
  assert.equal(checked, 48)
  await tab('收件顺序').click()
  await choose('查看渠道', 'email')
  const examples = JSON.parse(await readFile(base + 'inbox-order.json', 'utf8')).examples
  for (const [id, at] of [
    ['B1-C1', 1550],
    ['B1-C1-R2', 1641],
  ]) {
    await choose('跳到关键时刻', at)
    await expect(status).toHaveText('最新 ' + id)
    manual = true
    const [file] = await Promise.all([page.waitForEvent('download'), tab('保存这封测试邮件').click()])
    manual = false
    assert.equal(file.suggestedFilename(), 'Stock-TEST-' + id + '.eml')
    assert.deepEqual(await readFile(await file.path()), Buffer.from(examples[id].mail, 'base64'))
  }
  assert.equal(downloads, 2)
  await choose('跳到关键时刻', 5160)
  await expect(status).toHaveText('仅保留历史')
  assert.equal(await tab('保存这封测试邮件').count(), 0)
  await tab('前一秒').click()
  assert.equal(await tab('保存这封测试邮件').count(), 1)
  console.log('B-RETRY verified', { layouts: 20, direct: !layout })
  console.log('B-PAIR verified', { layouts: 20, direct: !layout })
  console.log('B-TEST late arrival vs evidence', { layouts: 10, direct: !layout })
  console.log('Inbox order', { layouts: 10, downloads, direct: !layout })
  console.log('B-TEST verified: 48 quote windows and 10 offline layouts.')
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
