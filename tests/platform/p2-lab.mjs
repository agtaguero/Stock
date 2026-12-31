// Read the local HTML into a fresh, disconnected browser without starting a server.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from '@playwright/test'

const source = process.argv[2] ?? 'docs/evidence/p2/lab.html'
assert.ok(source.endsWith('.html') && process.argv.length <= 3, 'Pass one generated local P2 HTML file')
const html = await readFile(source, 'utf8')
const blocks = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g))
assert.equal(blocks.length, 1)
assert.doesNotMatch(html, /__SCRIPT_HASH__|__P2_REPORT__/)
const digest = createHash('sha256').update(blocks[0][1]).digest('base64')
assert.ok(html.includes("script-src 'sha256-" + digest + "'"))
for (const policy of ['default-src', 'connect-src', 'img-src', 'base-uri', 'form-action'])
  assert.ok(html.includes(policy + " 'none'"))
const shots = process.env.GUANCHAO_SHOTS
if (shots) await mkdir(shots, { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_BIN,
  headless: true,
  args: ['--disable-gpu', '--disable-background-networking'],
})
try {
  const page = await browser.newPage({
    offline: true,
    locale: 'zh-CN',
    serviceWorkers: 'block',
    colorScheme: 'light',
    viewport: { width: 1440, height: 940 },
  })
  page.setDefaultTimeout(6000)
  const issues = []
  page.on('pageerror', e => issues.push(e.message))
  page.on('request', req => {
    issues.push('unexpected ' + req.resourceType())
  })
  page.on('console', message => {
    if (message.type() === 'error') issues.push(message.text().slice(0, 150))
  })
  page.on('popup', () => issues.push('popup'))
  await page.setContent(html)
  await page.evaluate(() => document.fonts.ready)
  const el = id => page.locator('#' + id)
  const text = async (id, value) => assert.equal((await el(id).innerText()).trim(), value, id)
  const group = name => page.getByRole('tab', { name, exact: true })
  const show = async (id, name) => {
    const tab = group(name)
    assert.equal(await tab.getAttribute('aria-selected'), 'true')
    assert.equal(await tab.getAttribute('aria-controls'), id)
    assert.equal(await page.getByRole('tabpanel').count(), 1)
    assert.ok(await el(id).isVisible())
    assert.equal(await page.evaluate(() => document.activeElement.id), id + '-tab')
  }
  const capture = async name => {
    if (shots) await page.screenshot({ path: join(shots, 'p2-' + name + '.png'), fullPage: true })
  }
  const open = async id => {
    const details = el(id).locator('details')
    await details.locator('summary').press('Enter')
    assert.ok(await details.evaluate(item => item.open))
  }
  assert.deepEqual(issues, [])
  assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN')
  assert.equal(await page.locator('script').count(), 1)
  assert.equal(
    await page
      .locator(
        'a,form,input,textarea,select,iframe,img,script[src],link,[contenteditable],object,embed,source,video,audio',
      )
      .count(),
    0,
  )
  assert.ok(await el('report').isVisible())
  await text('safety', '仅合成，零外发，未接生产')
  assert.match(await el('footprint').innerText(), /外部请求合计 0 次\s+模型费用 0\.00 元/)
  await page.keyboard.press('Tab')
  await show('market', '行情覆盖')
  await text('coverage', '93.88%')
  await text('market-summary', '应验 98 只，其中 92 只合格')
  await text('subscriptions', '6 个订阅')
  await text('upstream', '1 次模拟上游请求')
  await text('old-blocked', '已拦截')
  await text('private', '已隔离')
  assert.equal(await el('roster').locator('i').count(), 100)
  for (const [key, n] of Object.entries({
    qualified: 92,
    timeouts: 3,
    conflicts: 1,
    stale: 2,
    halts: 2,
  }))
    assert.equal(
      await el('roster')
        .locator('.' + key)
        .count(),
      n,
    )
  await capture('market')
  await open('market')
  await text('expected-math', '名录 100 − 确认停牌 2 = 98 只')
  await text('qualified-math', '应验 98 − 超时 3 − 冲突 1 − 过期 2 = 92 只')
  await text('coverage-math', '92 ÷ 98 = 93.88%')

  await group('行情覆盖').press('ArrowRight')
  await show('pairing', '模型配对')
  await text('assigned', '20')
  await text('common', '17')
  await text('dedup', '不重复计数')
  await text('exclude', '已退出严格配对')
  const compare = async () => {
    for (const [section, total, scores, rates] of [
      ['time-meters', 20, [18, 19], ['90%', '95%']],
      ['right-meters', 17, [16, 15], ['94.12%', '88.24%']],
    ]) {
      const rows = el(section).locator('.meter')
      assert.equal(await rows.count(), 2)
      for (const [i, n] of scores.entries()) {
        const row = rows.nth(i)
        assert.equal(await row.locator('.key').innerText(), i === 0 ? '通道 A' : '通道 B')
        assert.equal(await row.locator('.part').innerText(), n + ' / ' + total)
        assert.equal(await row.locator('b').innerText(), rates[i])
        assert.equal(await row.locator('.blocks i').count(), total)
        assert.equal(await row.locator('.blocks .hit').count(), n)
      }
    }
  }
  await compare()
  await capture('pairing')
  await open('pairing')
  assert.match(await el('ontime-math').innerText(), /18 ÷ 20 = 90%\s*B\s*19 ÷ 20 = 95%/)
  assert.match(await el('accuracy-math').innerText(), /16 ÷ 17 = 94\.12%\s*B\s*15 ÷ 17 = 88\.24%/)
  await el('empty').press('Space')
  assert.equal(await el('empty').getAttribute('aria-pressed'), 'true')
  assert.equal(await el('normal').getAttribute('aria-pressed'), 'false')
  assert.match(await el('pairing').innerText(), /证据不足/)
  assert.doesNotMatch(await el('pairing').innerText(), /%|NaN|Infinity|undefined|[0-9] ÷/)
  assert.ok((await el('regular').isHidden()) && (await el('pair-formulas').isHidden()))
  await capture('zero')
  await el('normal').click()
  assert.ok((await el('zero').isHidden()) && (await el('pair-formulas').isVisible()))
  await compare()

  await group('模型配对').press('End')
  await show('holdout', '留出恢复')
  await text('claim-count', '2 份申请，消耗 1 次')
  await text('recovered', '重启后恢复')
  await text('reused', '重试读取原结果，不再消耗留出样本。')
  await text('overlap', '已拦截')
  await text('revoked', '已拦截')
  await text('observations', '6 条合成观察')
  await text('gross', '5.60%')
  await text('net', '4.20%')
  await text('base', '5.00%')
  await text('outcome', '较基准 −0.80 个百分点')
  await text('orders', '模拟委托 0 笔')
  await capture('holdout')
  await open('holdout')
  await text('net-math', '560 bp − 成本 140 bp = 420 bp')
  await group('留出恢复').press('Home')
  await show('market', '行情覆盖')
  await page.keyboard.press('ArrowLeft')
  await show('holdout', '留出恢复')
  await page.keyboard.press('ArrowRight')
  await show('market', '行情覆盖')

  let layouts = 0
  const layout = async label => {
    const overflow = await page.evaluate(() => {
      const bad = []
      if (document.documentElement.scrollWidth > innerWidth + 1) bad.push('page')
      for (const item of document.querySelectorAll('body *:not(.sr-only)')) {
        if (item.clientWidth && item.scrollWidth > item.clientWidth + 1)
          bad.push(item.id || item.className || item.tagName)
      }
      for (const target of document.querySelectorAll('button,summary')) {
        if (!target.clientWidth) continue
        if (target.clientHeight < 40 || target.clientWidth < 40) bad.push('small ' + target.innerText)
      }
      return bad
    })
    assert.deepEqual(overflow, [], label + ' ' + overflow.join(','))
    layouts++
  }
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    for (const width of [320, 375, 430, 540, 560, 561, 680, 768, 800, 801, 960, 1120, 1440]) {
      await page.setViewportSize({ width, height: 850 })
      for (const name of ['行情覆盖', '模型配对', '留出恢复']) {
        await group(name).click()
        await layout([colorScheme, width, name].join(' '))
        if (name === '模型配对') {
          if (width === 375 && colorScheme === 'dark') await capture('narrow')
          await el('empty').click()
          await layout([colorScheme, width, 'zero'].join(' '))
          await el('normal').click()
        }
      }
    }
  }
  assert.deepEqual(issues, [])
  console.log(JSON.stringify({ groups: 3, layouts, offline: true, issues }))
} finally {
  await browser.close()
}
