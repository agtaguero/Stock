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
  let allowDownload = ''
  page.on('download', item => {
    if (!allowDownload || item.suggestedFilename() !== allowDownload) error.push('download')
    allowDownload = ''
  })
  for (const ev of ['popup', 'dialog']) page.on(ev, () => error.push(ev))
  page.setDefaultTimeout(9000)
  const $ = v => page.locator(v)
  const by = (role, name) => page.getByRole(role, { name, exact: true })
  const choose = (name, item) => by('combobox', name).selectOption(String(item))
  const fits = () =>
    page.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll(
          'main,.qr-channel,.qr-ch-options,.qr-ch-head,.qr-ch-equation,.qr-ch-stage,.qr-ch-summary,.qr-ch-grid,.qr-ch-point,.qr-ch-wallet,.qr-ch-case,.qr-ch-pair,.qr-ch-kv,.qr-ch-outcome,.qr-ch-pager,.qr-ch-final,.qr-ch-log,.qr-ch-pick,.qr-ch-evidence,.qr-vc,.qr-vc-head,.qr-vc-card,.qr-vc-nav,.qr-vc-tail,.qr-vc-pair,.qr-vc-actions,.qr-pa-panel,.qr-pa-choice,.qr-pa-line,.qr-pa-cost,.qr-pa-edit,.qr-pa-fields,.qr-pa-more,.qr-pa-actions,.qr-pf-modes,.qr-pf-content,.qr-pf-input,.qr-pf-list,.qr-pf-row,.qr-pf-fields,.qr-pf-review,.qr-dg-marks,.qr-dg-row,.qr-dg-day,.qr-dg-head,.qr-dg-part,.qr-dg-check,.qr-dg-bars',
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
  await tap('何时看到')
  await expect(count).toHaveText(['10 / 20', '9 / 20'])
  await expect(head).toContainText('P009')
  await expect(cells).toHaveText(['1,400 股', '手记已过期'])
  await expect($('.qr-ch-log').last()).toContainText('记下时已过期')
  const proof = $('.qr-ch-evidence')
  const timings = $('.qr-ch-summary summary').first()
  await timings.tap()
  await expect(proof.first()).toContainText('10 份 · 31 / 70 秒')
  await expect(proof.last()).toContainText('10 份 · 46 / 1285 秒')
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme })
    for (const zoom of [100, 130]) {
      await page.evaluate(z => {
        document.documentElement.style.fontSize = z + '%'
      }, zoom)
      for (const width of [320, 390, 768, 1024, 1366]) {
        await page.setViewportSize({ width, height: width > 900 ? 1024 : 852 })
        assert.deepEqual(await fits(), [])
        if (shots && zoom === 100 && [390, 1366].includes(width)) {
          await page.evaluate(() => window.scrollTo(0, 0))
          await page.screenshot({ path: join(shots, 'read-' + colorScheme + '-' + width + '.png') })
          if (width === 390) {
            await $('.qr-ch-pick').evaluate(n => n.scrollIntoView({ block: 'start' }))
            await page.screenshot({ path: join(shots, 'read-clock-' + colorScheme + '-390.png') })
          }
        }
      }
    }
  }
  await timings.tap()
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '100%'
  })
  await page.setViewportSize({ width: 390, height: 852 })
  await choose('逐份核对', 11)
  await expect(cells).toHaveText(['1,300 股', '100 股'])
  await choose('计划方向', 'sell')
  await expect(head).toContainText('P012')
  await expect(cells).toHaveText(['1,300 股', '100 股'])
  await choose('计划方向', 'all')
  await tap('上一份')
  await expect(head).toContainText('P011')
  await expect($('.qr-ch-outcome').last()).toContainText('邮件 09:31:40 起算')
  await choose('查看渠道', 'phone')
  await expect(cells.last()).toHaveText('手记已过期')
  await tap('下一份')
  await expect(head).toContainText('P012')
  const ledger = JSON.parse(await readFile(base + 'read-times.json', 'utf8'))
  for (const { capital, source, wait, summary } of ledger.runs) {
    await choose('虚拟本金', capital)
    await choose('查看渠道', source)
    await choose('送达后至少等', wait)
    await expect(count).toHaveText([summary.all.base + ' / 20', summary.all.seen + ' / 20'])
  }
  await tap('用本机手记')
  await expect(count).toHaveCount(0)
  const paper = await readFile(base + 'cohort-views.csv', 'utf8')
  const three = [file('log.csv', paper), ...sample]
  await csv.setInputFiles(three)
  await expect(message).toContainText('20 份计划')
  await expect(csv).toHaveValue('')
  await expect(head).toContainText('P001')
  await expect(count).toHaveText(['10 / 20', '9 / 20'])
  await choose('逐份核对', 4)
  await expect(cells).toHaveText(['送达未证实', '送达未证实'])
  await expect($('.qr-ch-log').last()).toContainText('09:31:15')
  for (const change of ['S018', 'private-string']) {
    await csv.setInputFiles([file('private-file.csv', paper.replace('S019', change)), ...sample])
    await expect(message).not.toContainText('正在核对')
    await expect(count).toHaveCount(0)
    assert.doesNotMatch(await $('main').textContent(), /private-string|private-file|P001|P005/)
  }
  const empty =
    paper.split('\n')[0] + '\n' + rows.map(v => v.split(',').slice(0, 4).join(',') + ',,,,').join('\n')
  await csv.setInputFiles([
    file('a.csv', heads[1] + rows.join('\n') + '\n'),
    file('b.csv', heads[0]),
    file('c.csv', empty),
  ])
  await expect(message).toContainText('25 份计划')
  await choose('逐份核对', 24)
  await expect(head).toContainText('P124')
  await expect(cells.last()).toHaveText('缺查看手记')
  await choose('计划方向', 'sell')
  await expect(head).toHaveCount(0)
  await expect($('.qr-ch-left')).toContainText('这个方向没有计划')
  await tap('清除本页')
  await expect(message).toHaveText('已清除。')
  await tap('按时刻填手记')
  const entry = $('.qr-vc')
  const textBox = label => by('textbox', label)
  const email = textBox('邮件记下')
  const go = by('button', '用这份手记复盘')
  const days = by('combobox', '手记日期与计划')
  await expect(days).toHaveValue('8')
  await expect(email).toHaveValue('10:06:40')
  await expect(entry).toContainText('记下时已截止')
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme })
    for (const zoom of [100, 130]) {
      await page.evaluate(z => {
        document.documentElement.style.fontSize = z + '%'
      }, zoom)
      for (const width of [320, 390, 768, 1024, 1366]) {
        await page.setViewportSize({ width, height: width > 900 ? 960 : 864 })
        await entry.evaluate(n => n.scrollIntoView({ block: 'start' }))
        if (shots && zoom === 100 && [390, 1366].includes(width)) {
          if (width === 1366) await page.evaluate(() => window.scrollTo(0, 0))
          await page.screenshot({
            path: join(shots, 'view-clock-' + colorScheme + '-' + width + '.png'),
          })
        }
        assert.deepEqual(await fits(), [])
      }
    }
  }
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '100%'
  })
  await page.setViewportSize({ width: 390, height: 872 })
  await go.tap()
  await expect(count).toHaveText(['10 / 20', '9 / 20'])
  await email.fill('093021')
  await expect(count).toHaveCount(0)
  await expect(go).toBeDisabled()
  await expect(days).toBeDisabled()
  await expect(entry).toContainText('不能早于看到')
  await email.fill('093023')
  await go.tap()
  await expect(count).toHaveText(['10 / 20', '10 / 20'])
  await expect(cells).toHaveText(['1,400 股', '1,400 股'])
  await tap('生成空白表')
  const blank = await textBox('空白手记 CSV').inputValue()
  assert.equal(
    blank,
    paper
      .trim()
      .split('\n')
      .map((line, i) => (i ? line.split(',').slice(0, 4).join(',') + ',,,,' : line))
      .join('\n') + '\n',
  )
  const download = async (label, filename, expected) => {
    assert.equal(allowDownload, '')
    allowDownload = filename
    const [item] = await Promise.all([page.waitForEvent('download'), tap(label)])
    assert.equal(allowDownload, '')
    assert.equal(item.suggestedFilename(), filename)
    assert.equal(await readFile(await item.path(), 'utf8'), expected)
    await item.delete()
  }
  await download('下载空白手记 CSV', 'Stock-views-blank.csv', blank)
  await tap('填写本人手记')
  await expect(entry).toHaveCount(0)
  await csv.setInputFiles(file('v.csv', blank))
  await expect(entry).toContainText('单张手记')
  await expect(go).toHaveCount(0)
  await expect(csv).toHaveValue('')
  await page.clock.setFixedTime(new Date('2027-01-04T01:31:10Z'))
  const now = by('group', '手机手记').getByRole('button', { name: '此刻看到并记下' })
  await now.tap()
  await expect(textBox('手机看到')).toHaveValue('09:31:10')
  await expect(textBox('手机记下')).toHaveValue('09:31:10')
  await tap('清除手机时刻')
  await days.selectOption('8')
  await now.tap()
  await expect(entry).toContainText('本机北京时间与本行日期不符')
  await expect(textBox('手机记下')).toHaveValue('')
  await textBox('邮件看到').fill('093022')
  await email.fill('09:30:23')
  await tap('生成手记表')
  const notes = await textBox('已填手记 CSV').inputValue()
  assert.equal(notes, blank.replace('2027-01-14,,,,', '2027-01-14,,,22,23'))
  await download('下载已填手记 CSV', 'Stock-views.csv', notes)
  await tap('清除邮件时刻')
  await expect(textBox('已填手记 CSV')).toHaveCount(0)
  await expect(email).toHaveValue('')
  await csv.setInputFiles([...sample, file('v.csv', notes)])
  await go.tap()
  await expect(count).toHaveText(['10 / 20', '1 / 20'])
  await days.selectOption('2')
  await expect(count).toHaveCount(0)
  await expect(email).toBeDisabled()
  await csv.setInputFiles(sample)
  await expect(go).toBeEnabled()
  await expect(entry).toContainText('手机 0 份')
  await textBox('手机看到').fill('093001')
  await textBox('手机记下').fill('093008')
  await expect(entry).toContainText('不能早于这一路的送达')
  await tap('清除本页')
  await expect(entry).toHaveCount(0)
  await csv.setInputFiles(file('private-file.csv', paper.replace('P001', 'private-string')))
  await expect(message).not.toContainText('正在核对')
  assert.doesNotMatch(await $('main').textContent(), /private-string|private-file|P001|P009/)
  await expect(entry).toHaveCount(0)
  await tap('看后决定')
  const decision = $('.qr-pa-choice')
  await expect(decision).toContainText('P001')
  await expect(decision).toContainText('−0.130 元')
  await expect(count).toHaveText(['16 / 20', '6 / 20'])
  await expect($('.qr-ch-summary')).toContainText('31.51 元')
  await expect(by('button', '查看决定表文本')).toHaveCount(0)
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme })
    for (const zoom of [100, 130]) {
      await page.evaluate(z => {
        document.documentElement.style.fontSize = z + '%'
      }, zoom)
      for (const width of [320, 390, 768, 1024, 1366]) {
        await page.setViewportSize({ width, height: width > 900 ? 1050 : 852 })
        assert.deepEqual(await fits(), [])
        if (shots && zoom === 100 && [390, 1366].includes(width)) {
          if (width === 390) await $('.qr-ch-pick').evaluate(n => n.scrollIntoView({ block: 'start' }))
          else await page.evaluate(() => window.scrollTo(0, 0))
          await page.screenshot({ path: join(shots, 'actions-' + colorScheme + '-' + width + '.png') })
        }
        await tap('改一条虚构记录')
        assert.deepEqual(await fits(), [])
        await expect(textBox('自记成交股数')).toHaveValue('300')
        await tap('放弃修改')
      }
    }
  }
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '100%'
  })
  await page.setViewportSize({ width: 390, height: 852 })
  await tap('下一份')
  await expect(decision).toContainText('决定与起点同秒')
  await choose('逐份核对', 8)
  await expect(decision).toContainText('本人决定 · 迟记')
  await expect(decision).toContainText('10:06:40')
  await choose('逐份核对', 14)
  await choose('送达后至少等', 5)
  await expect(decision).toContainText('另一路先满足')
  await choose('查看渠道', 'email')
  await expect(decision).toContainText('同路可核对')
  const registered = JSON.parse(await readFile(base + 'personal-actions.json', 'utf8'))
  for (const { capital, source, wait, summary } of registered.runs) {
    await choose('虚拟本金', capital)
    await choose('查看渠道', source)
    await choose('送达后至少等', wait)
    await expect(count).toHaveText(['16 / 20', summary.all.reasons.paired + ' / 20'])
  }
  await tap('用本人记录')
  await expect(decision).toHaveCount(0)
  await csv.setInputFiles(three)
  await expect(count).toHaveText(['0 / 20', '0 / 20'])
  await expect(decision).toContainText('未记录')
  await tap('填写或更改此条')
  await expect(textBox('决定时间')).toHaveValue('')
  await tap('记入本页')
  await expect($('.qr-pa-edit')).toContainText('请先区分')
  await choose('本人参考渠道', 'phone')
  await choose('决定类别', 'order')
  await textBox('决定时间').fill('093111')
  await textBox('记下决定').fill('09:34:50')
  await textBox('自记委托股数').fill('300')
  await textBox('自记成交股数').fill('100')
  await textBox('不含费成交额（元）').fill('2015.123')
  await tap('记入本页')
  await expect($('.qr-pa-edit')).toContainText('最多两位')
  await textBox('不含费成交额（元）').fill('2015.12')
  await tap('记入本页')
  await expect(decision).toContainText('部分成交')
  await expect(decision).toContainText('2,015.12 元 / 待核')
  await expect(count).toHaveText(['1 / 20', '1 / 20'])
  await tap('查看决定表文本')
  const actionText = textBox('本人决定 CSV')
  const exported = await actionText.inputValue()
  assert.match(exported, /P001,1,2027-01-04,buy,phone,order,71,290,300,100,201512,\n/)
  assert.ok(
    exported
      .split('\n')
      .slice(2, 21)
      .every(row => row.endsWith(',,,,,,,,')),
  )
  await tap('收起文本')
  await expect(actionText).toHaveCount(0)
  await tap('清除本页')
  await expect(decision).toHaveCount(0)
  await csv.setInputFiles([file('own.csv', exported), ...three])
  await expect(count).toHaveText(['1 / 20', '1 / 20'])
  await tap('填写或更改此条')
  await expect(textBox('不含费成交额（元）')).toHaveValue('2015.12')
  await tap('此条改回未记录')
  await expect(count).toHaveText(['0 / 20', '0 / 20'])
  const actionExample = await readFile(base + 'cohort-actions.csv', 'utf8')
  const four = [file('actions.csv', actionExample), ...three]
  await csv.setInputFiles(four)
  await expect(count).toHaveText(['16 / 20', '6 / 20'])
  await tap('查看决定表文本')
  await expect(actionText).toHaveValue(actionExample)
  // A local draft can replace one decision only after reviewing its aggregate.
  const rowField = (n, part) => textBox('第 ' + n + ' 笔成交' + part)
  const fee = textBox('整单交易费（元）')
  const review = by('group', '待确认的逐笔汇总')
  const approve = by('button', '确认汇总并记入本页')
  const verify = by('button', '核对逐笔汇总')
  const applyRow = async (n, time, shares, price) => {
    await rowField(n, '时间').fill(time)
    await rowField(n, '股数').fill(shares)
    await rowField(n, '单价（元）').fill(price)
  }
  const startRows = async () => {
    await by('button', '填写或更改此条').press('Enter')
    await expect(actionText).toHaveCount(0)
    await expect(textBox('自记成交股数')).toHaveValue('300')
    await by('button', '逐笔填成交').press('Enter')
    await expect(fee).toBeFocused()
    await expect(fee).toHaveValue('')
    await expect(textBox('不含费成交额（元）')).toHaveCount(0)
  }
  const mainRows = async () => {
    await startRows()
    await fee.fill('5.09')
    await applyRow(1, '093130', '100', '20.30')
    await tap('添加一笔')
    await applyRow(2, '09:33:05', '200', '20.36')
    await verify.press('Enter')
    await expect(review).toBeFocused()
  }
  await startRows()
  await verify.press('Enter')
  await expect(rowField(1, '时间')).toBeFocused()
  await expect(rowField(1, '时间')).toHaveAttribute('aria-invalid', 'true')
  await applyRow(1, '093130', '100', '20.30')
  await by('button', '添加一笔').press('Space')
  await expect(rowField(2, '时间')).toBeFocused()
  await applyRow(2, '09:31:30', '100', '20.3')
  const errorField = async (field, reason) => {
    await verify.press('Enter')
    await expect(field).toBeFocused()
    await expect(field).toHaveAccessibleDescription(reason)
    await expect(review).toHaveCount(0)
    await expect(approve).toHaveCount(0)
  }
  await choose('本人参考渠道', '')
  await errorField(by('combobox', '本人参考渠道'), /参考的渠道/)
  await choose('本人参考渠道', 'phone')
  await textBox('记下决定').fill('093110')
  await errorField(textBox('记下决定'), /早于本人决定/)
  await textBox('记下决定').fill('09:42:40')
  await errorField(rowField(2, '时间'), /无法判断是否重复/)
  await rowField(2, '时间').fill('093129')
  await errorField(rowField(2, '时间'), /上一笔/)
  await applyRow(2, '09:33:05', '401', '20.36')
  await errorField(rowField(2, '股数'), /累计/)
  await rowField(2, '股数').fill('200')
  await rowField(2, '单价（元）').fill('2036')
  await errorField(rowField(2, '单价（元）'), /单位为元/)
  await rowField(2, '单价（元）').fill('20.36')
  await fee.fill('5.091')
  await errorField(fee, /两位小数/)
  await expect(rowField(1, '时间')).toHaveValue('093130')
  await fee.fill('')
  await verify.press('Enter')
  await expect(review).toBeFocused()
  await expect(review).toContainText('待核')
  await fee.fill('5.09')
  await expect(review).toHaveCount(0)
  await verify.press('Enter')
  await expect(review).toContainText('6,102.00 元')
  await expect(review).toContainText('20.340 元 / 股')
  await expect(review).toContainText('5.09 元')
  await expect(review).toContainText('部分成交')
  await expect($('.qr-pf-saved')).toBeVisible()
  await expect($('.qr-pf-input')).toContainText('模拟起点和截止只影响对照')
  await expect(count).toHaveText(['16 / 20', '6 / 20'])
  await expect(by('button', '查看决定表文本')).toHaveCount(0)
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme })
    for (const zoom of [100, 130]) {
      await page.evaluate(z => {
        document.documentElement.style.fontSize = z + '%'
      }, zoom)
      for (const width of [320, 390, 768, 1024, 1366]) {
        await page.setViewportSize({ width, height: width > 900 ? 1050 : 852 })
        assert.deepEqual(await fits(), [])
        if (shots && zoom === 100 && [390, 1366].includes(width))
          await $('.qr-pa-edit').screenshot({
            path: join(shots, 'fills-' + colorScheme + '-' + width + '.png'),
          })
      }
    }
  }
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '100%'
  })
  await page.setViewportSize({ width: 390, height: 852 })
  // A programmatic value change without input/change must not allow an old review to commit.
  await rowField(2, '股数').evaluate(n => {
    n.value = '201'
  })
  await approve.press('Enter')
  await expect(review).toHaveCount(0)
  await expect(rowField(2, '股数')).toHaveValue('201')
  await verify.press('Enter')
  await tap('返回修改逐笔')
  await expect(rowField(1, '时间')).toBeFocused()
  await tap('删除第 1 笔')
  await expect(rowField(1, '股数')).toHaveValue('201')
  await expect(rowField(2, '股数')).toHaveCount(0)
  await tap('清空第 1 笔')
  await expect(rowField(1, '股数')).toHaveValue('')
  await applyRow(1, '093137', '5', '20.07')
  await verify.press('Enter')
  await tap('直接填汇总')
  await expect(approve).toHaveCount(0)
  for (const label of ['自记成交股数', '不含费成交额（元）', '交易费（元）'])
    await expect(textBox(label)).toHaveValue('')
  await tap('放弃修改')
  await expect(decision).toContainText('6,102.00 元 / 5.09 元')
  await mainRows()
  await page.keyboard.press('Tab')
  await expect(approve).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(by('button', '填写或更改此条')).toBeFocused()
  await expect($('.qr-pf-row')).toHaveCount(0)
  await expect(decision).toContainText('20.340 / 20.470')
  await expect(decision).toContainText('−0.130 元')
  await tap('查看决定表文本')
  await expect(actionText).toHaveValue(actionExample)
  await mainRows()
  await choose('逐份核对', 1)
  await expect(review).toHaveCount(0)
  await expect(decision).toContainText('P002')
  await choose('逐份核对', 0)
  await startRows()
  const add = by('button', '添加一笔')
  await add.evaluate(button => {
    for (let i = 0; i < 34; i++) button.click()
  })
  await expect(add).toBeDisabled()
  await expect($('.qr-pf-row')).toHaveCount(32)
  await expect(rowField(32, '时间')).toBeFocused()
  await tap('删除第 32 笔')
  await expect(add).toBeEnabled()
  await tap('清除本页')
  await expect($('.qr-pa-panel')).toHaveCount(0)
  await csv.setInputFiles(four)
  await mainRows()
  await csv.setInputFiles(three)
  await expect(approve).toHaveCount(0)
  await expect(decision).toContainText('未记录')
  await expect(count).toHaveText(['0 / 20', '0 / 20'])
  await csv.setInputFiles(four)
  await tap('查看决定表文本')
  await expect(actionText).toHaveValue(actionExample)
  console.log(
    'B-LAG multiple fills. 20 layouts, exact CSV, review, stale inputs, fees, ordering and 32-row cap',
  )
  await csv.setInputFiles([
    ...three,
    file('hidden.csv', actionExample.replace('P001', 'private-string')),
  ])
  await expect(message).not.toContainText('正在核对')
  await expect(actionText).toHaveCount(0)
  await expect(decision).toHaveCount(0)
  assert.doesNotMatch(await $('main').textContent(), /private-string|hidden.csv|2,015.12|P001/)
  await tap('本机表格')
  await tap('20 份计划')
  await tap('拆开估值差')
  const edge = $('.qr-dg-edge')
  const dailyChange = $('.qr-dg-change')
  const totalParts = $('.qr-ch-summary .qr-dg-part b')
  await expect(edge).toHaveText('−2,601.42')
  await expect(totalParts).toHaveText(['−758.00', '−235.00', '−1,762.00', '+153.58'])
  await expect(dailyChange).toHaveText('−209.52')
  const dailyList = page.getByText(/逐日变化与累计差/)
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme })
    for (const zoom of [100, 130]) {
      await page.evaluate(z => {
        document.documentElement.style.fontSize = z + '%'
      }, zoom)
      for (const width of [320, 390, 768, 1024, 1366]) {
        await page.setViewportSize({ width, height: width > 900 ? 1050 : 852 })
        assert.deepEqual(await fits(), [])
        if (shots && zoom === 100 && [390, 1366].includes(width)) {
          if (width === 390) await $('.qr-dg-panel').evaluate(n => n.scrollIntoView({ block: 'start' }))
          else await page.evaluate(() => window.scrollTo(0, 0))
          await page.screenshot({ path: join(shots, 'amounts-' + colorScheme + '-' + width + '.png') })
        }
        await dailyList.tap()
        await $('.qr-ch-outcome summary').first().tap()
        assert.deepEqual(await fits(), [])
        await dailyList.tap()
        await $('.qr-ch-outcome summary').first().tap()
      }
    }
  }
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '100%'
  })
  await page.setViewportSize({ width: 390, height: 852 })
  await $('.qr-dg-jump').first().tap()
  await expect(dailyChange).toHaveText('−764.23')
  await $('.qr-dg-jump').last().press('Enter')
  await expect(dailyChange).toHaveText('+665.33')
  await dailyList.tap()
  await $('.qr-dg-row').nth(17).tap()
  await expect(by('combobox', '按日拆开')).toBeFocused()
  await expect(dailyChange).toHaveText('+273.00')
  await expect($('.qr-dg-day')).toContainText('两档都没成交')
  const amounts = JSON.parse(await readFile(base + 'delay-amounts.json', 'utf8'))
  assert.equal(amounts.runs.length, 120)
  const amountText = n =>
    (n < 0 ? '−' : n > 0 ? '+' : '') +
    (Math.abs(n) / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  for (const { capital, mode, early, late, summary } of amounts.runs) {
    if (early === 0 && late === 1) {
      await choose('收件方式', mode)
      await choose('虚拟本金', capital)
    }
    const duration = v => (v ? v + ' 分钟' : '原队')
    await by('combobox', '后档减前档').selectOption({ label: duration(late) + ' − ' + duration(early) })
    await expect(edge).toHaveText(amountText(summary.edge))
    await expect(totalParts).toHaveText(
      ['carry', 'price', 'extra', 'fees'].map(k => amountText(summary.parts[k])),
    )
    await expect(by('combobox', '按日拆开')).toHaveValue('17')
    await expect($('.qr-dg-row')).toHaveCount(20)
  }
  await tap('比较两路提醒')
  await expect(edge).toHaveCount(0)
  await expect(count).toHaveText(['10 / 20', '10 / 20'])
  await tap('三天反例')
  await tap('拆开估值差')
  await expect($('.qr-dg-row')).toHaveCount(3)
  await tap('本机表格')
  await csv.setInputFiles(sample)
  await tap('拆开估值差')
  await expect(edge).toHaveText('−2,601.42')
  const unknown = file('not-displayed.csv', sample[1].buffer.toString().replace('2200,2053,', '2200,,'))
  await csv.setInputFiles([unknown, sample[0]])
  await expect(message).toContainText('20 份计划')
  await tap('拆开估值差')
  await expect(edge).toHaveText('−2,601.42')
  await expect(dailyChange).toHaveText('待核')
  await expect($('.qr-dg-jump')).toHaveCount(0)
  await expect($('.qr-ch-summary')).toContainText('2 次变化待核')
  await tap('下一份')
  await expect(dailyChange).toHaveText('待核')
  await tap('下一份')
  await expect(dailyChange).not.toHaveText('待核')
  await tap('清除本页')
  await expect(edge).toHaveCount(0)
  assert.doesNotMatch(await $('main').textContent(), /not-displayed.csv|2,601.42|P001/)
  console.log(
    'B-LAG amounts. 20 layouts, 120 pairs, 2,400 rows, cash and holdings, missing and clearing',
  )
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
  await tap('何时看到')
  await tap('用本机手记')
  for (const action of ['清除本页', '回到虚构手记']) {
    await csv.setInputFiles(three)
    await expect(message).toContainText('正在核对')
    await tap(action)
    await page.evaluate(async () => {
      const delayed = window.releaseReads.splice(0)
      if (delayed.length !== 3) throw Error('three delayed files required')
      for (const trigger of delayed) trigger()
      await new Promise(resolve => setTimeout(resolve, 120))
    })
    if (action === '清除本页') await expect(head).toHaveCount(0)
    else await expect(head).toContainText('P009')
    await expect(message).not.toContainText('20 份计划')
  }
  await tap('按时刻填手记')
  await tap('填写本人手记')
  await csv.setInputFiles(three)
  await expect(message).toContainText('正在核对')
  await tap('清除本页')
  await page.evaluate(async () => {
    const delayed = window.releaseReads.splice(0)
    if (delayed.length !== 3) throw Error('missing delayed files for the editor')
    for (const trigger of delayed) trigger()
    await new Promise(resolve => setTimeout(resolve, 120))
  })
  await expect(entry).toHaveCount(0)
  await expect(message).toHaveText('已清除。')
  await tap('看后决定')
  await tap('用本人记录')
  for (const action of ['清除本页', '回到虚构决定']) {
    await csv.setInputFiles(four)
    await expect(message).toContainText('正在核对')
    await tap(action)
    await page.evaluate(async () => {
      const delayed = window.releaseReads.splice(0)
      if (delayed.length !== 4) throw Error('four delayed files required')
      for (const trigger of delayed) trigger()
      await new Promise(resolve => setTimeout(resolve, 120))
    })
    if (action === '清除本页') await expect(decision).toHaveCount(0)
    else await expect(decision).toContainText('P001')
    await expect(message).not.toContainText('本人自记')
    await expect(by('button', '查看决定表文本')).toHaveCount(0)
  }
  console.log('B-LAG decisions', {
    layouts: 20,
    scenarios: registered.runs.length,
    late: 2,
    direct: !layout,
  })
  await tap('改一条虚构记录')
  await tap('逐笔填成交')
  await applyRow(1, '093130', '97', '20.13')
  await verify.press('Enter')
  await expect(review).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')))
  await expect($('.qr-channel')).toHaveCount(0)
  if (layout) await page.setContent(text)
  else await page.reload()
  await expect(head).toContainText('P001')
  await expect(count).toHaveText(['10 / 20', '10 / 20'])
  assert.deepEqual(error, [])
  console.log(
    'B-LAG two channels. 3 × 20 light/dark layouts, 2 explicit CSV downloads, clock entry and reimport, 16 parameter pairs and 48 verified reading scenarios, keyboard, touch, files, stale reads and reset, no external requests',
  )
} finally {
  await browser.close()
}
