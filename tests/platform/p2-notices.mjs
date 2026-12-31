// Inspect a generated offline page without a server, account, notification API or live market.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from '@playwright/test'

const path = process.argv[2] ?? 'docs/evidence/p2/notices.html'
assert.ok(path.endsWith('.html') && process.argv.length <= 3, 'Pass one generated notices HTML file')
const html = await readFile(path, 'utf8')
const scripts = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g))
assert.equal(scripts.length, 1)
const script = scripts[0][1]
const digest = createHash('sha256').update(script).digest('base64')
assert.ok(html.includes("script-src 'sha256-" + digest + "'"))
for (const name of ['default-src', 'connect-src', 'img-src', 'base-uri', 'form-action'])
  assert.ok(html.includes(name + " 'none'"))
assert.doesNotMatch(html, /__(?:NOTICES|SCRIPT_HASH)__|https?:\/\//i)
const data = JSON.parse(script.match(/const notices = (\{[^\r\n]*\})/)[1])
assert.deepEqual(Object.keys(data).sort(), ['cases', 'externalSends', 'orders', 'spentFen'])
assert.deepEqual([data.externalSends, data.orders, data.spentFen], [0, 0, 0])
// A displayed update and the receipt of the original order are independent.
const phone = ['已确认', 1, '09:30:10', true]
const email = ['已确认', 1, '09:30:40', true]
const expected = {
  both: [phone, email],
  emailOnly: [['未订阅', 0, null, false], email],
  retry: [phone, ['已确认', 2, '09:31:40', true]],
  unknown: [
    ['结果未知', 1, null, false],
    ['服务商受理', 1, null, false],
  ],
  expired: [
    ['已过期', 1, null, true],
    ['已过期', 0, null, true],
  ],
  revoked: [
    ['明确失败', 3, null, false],
    ['已撤权', 0, null, false],
  ],
  corrected: [phone, ['已确认', 1, '09:30:40', false]],
  offline: [
    ['已取代', 1, null, true],
    ['已取代', 0, null, true],
  ],
  restored: [
    ['已停发', 1, null, false],
    ['已停发', 0, null, false],
  ],
}
assert.deepEqual(
  data.cases.map(c => c.id),
  Object.keys(expected),
)
for (const item of data.cases) {
  assert.deepEqual(Object.keys(item).sort(), [
    'delay',
    'email',
    'first',
    'id',
    'note',
    'phone',
    'summary',
    'title',
  ])
  for (const row of item.delay)
    assert.deepEqual(Object.keys(row).sort(), [
      'askFen',
      'differenceFen',
      'label',
      'start',
      'status',
      'visible',
    ])
  const channels = [item.phone, item.email].map(c => [
    c.state,
    c.attempts,
    c.confirmedAt,
    c.subject !== null && c.body !== null,
  ])
  assert.deepEqual(channels, expected[item.id], item.id)
  assert.equal(
    item.first,
    channels
      .map(c => c[2])
      .filter(Boolean)
      .sort()[0] ?? null,
  )
  if (['both', 'corrected', 'offline'].includes(item.id))
    assert.match(item.summary, /700.*20\.44.*700.*撤/)
  else assert.doesNotMatch(item.summary, /700/)
  for (const ch of [item.phone, item.email]) {
    assert.deepEqual(Object.keys(ch).sort(), [
      'attempts',
      'body',
      'confirmedAt',
      'state',
      'subject',
      'trace',
    ])
    assert.equal(ch.subject === null, ch.body === null)
    if (ch.subject !== null) {
      assert.match(ch.subject, /模拟/)
      assert.match(ch.body, /B-TEST \/ 1\.0.*TEST19/)
    }
  }
}
assert.doesNotMatch(JSON.stringify(data), /@|1[3-9]\d{9}|https?:\/\//i)
const baseline = ['B 队', '候选报价', '0.00 元', '09:30:00', '09:30:01', '20.40 元']
const fromPhone = [
  baseline,
  ['+1 分钟', '候选报价', '+0.05 元', '09:31:10', '09:31:15', '20.45 元'],
  ['+5 分钟', '候选报价', '−0.04 元', '09:35:10', '09:35:11', '20.36 元'],
  ['+15 分钟', '候选报价', '+0.08 元', '09:45:10', '09:45:11', '20.48 元'],
  ['+30 分钟', '计划已失效', '—', '10:00:10', '—', '—'],
]
const fromEmail = [
  baseline,
  ['+1 分钟', '候选报价', '−0.04 元', '09:31:40', '09:35:11', '20.36 元'],
  ['+5 分钟', '候选报价', '+0.08 元', '09:35:40', '09:45:11', '20.48 元'],
  ['+15 分钟', '无合格报价', '—', '09:45:40', '—', '—'],
  ['+30 分钟', '计划已失效', '—', '10:00:40', '—', '—'],
]
const unconfirmed = [
  baseline,
  ...[1, 5, 15, 30].map(minutes => ['+' + minutes + ' 分钟', '送达未证实', '—', '—', '—', '—']),
]
const shots = process.env.GUANCHAO_SHOTS
if (shots) await mkdir(shots, { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_BIN,
  headless: true,
  args: [
    '--disable-gpu',
    '--disable-background-networking',
    '--renderer-process-limit=1',
    '--num-raster-threads=1',
  ],
})
try {
  const page = await browser.newPage({
    offline: true,
    hasTouch: true,
    locale: 'zh-CN',
    serviceWorkers: 'block',
    colorScheme: 'light',
    viewport: { width: 1440, height: 940 },
  })
  page.setDefaultTimeout(6000)
  const issues = []
  page.on('pageerror', e => issues.push(e.message))
  page.on('request', req => issues.push('unexpected ' + req.resourceType()))
  page.on('console', m => {
    if (m.type() === 'error') issues.push(m.text().slice(0, 120))
  })
  page.on('popup', () => issues.push('popup'))
  page.on('download', () => issues.push('download'))
  await page.setContent(html)
  await page.evaluate(() => document.fonts.ready)
  const el = id => page.locator('#' + id)
  const focus = async id => assert.equal(await page.evaluate(() => document.activeElement.id), id)
  const capture = async name => {
    if (shots) await page.screenshot({ path: join(shots, 'notices-' + name + '.png'), fullPage: true })
  }
  assert.deepEqual(issues, [])
  assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN')
  assert.equal(await page.locator('script').count(), 1)
  assert.equal(
    await page
      .locator(
        'a,form,input,textarea,iframe,img,script[src],link,[contenteditable],object,embed,source,video,audio',
      )
      .count(),
    0,
  )
  assert.ok(await el('report').isVisible())
  assert.equal((await el('safety').innerText()).trim(), '仅模拟，无真实外发、交易或费用')
  assert.match(
    await el('context').innerText(),
    /B-TEST \/ 1\.0[\s\S]*TEST19[\s\S]*1,400 股[\s\S]*20\.50 元[\s\S]*09:30:00 至 09:55:00/,
  )
  assert.match(
    await page.locator('footer').innerText(),
    /与失败的六例研究相互独立[\s\S]*真实外发 0 次\s+实盘委托 0 笔\s+费用 0\.00 元/,
  )
  assert.match(await page.locator('.note').innerText(), /不据此推断成交/)
  const select = page.getByRole('combobox', { name: '测试情景' })
  assert.deepEqual(
    await select.locator('option').allTextContents(),
    data.cases.map(c => c.title),
  )
  await page.keyboard.press('Tab')
  await focus('jump')
  await page.keyboard.press('Enter')
  await focus('delay-title')
  await page.keyboard.press('Tab')
  await focus('back')
  await page.keyboard.press('Space')
  await focus('scenario')
  await select.press('ArrowDown')
  assert.equal(await select.inputValue(), 'emailOnly')
  await select.press('Home')
  assert.equal(await select.inputValue(), 'both')
  await el('previous').press('Enter')
  assert.equal(await select.inputValue(), 'restored')
  await el('next').press('Space')
  assert.equal(await select.inputValue(), 'both')
  await el('phone').press('ArrowRight')
  await focus('email')
  assert.equal(await el('email').getAttribute('aria-pressed'), 'true')
  await el('email').press('ArrowLeft')
  await focus('phone')
  await el('phone').press('End')
  await focus('email')
  await el('email').press('Home')
  await focus('phone')
  let views = 0
  for (const [index, item] of data.cases.entries()) {
    await select.selectOption(item.id)
    assert.equal(await el('position').innerText(), index + 1 + ' / ' + data.cases.length)
    assert.equal(await el('note').innerText(), item.note)
    assert.equal(await el('summary').innerText(), item.summary)
    for (const key of ['phone', 'email']) {
      const channel = item[key]
      await el(key).click()
      const actual = await page.evaluate(() => {
        const el = id => document.getElementById(id)
        const text = id => el(id).innerText
        return {
          selected: document.querySelectorAll('[aria-pressed=true]').length,
          active: document.querySelector('[aria-pressed=true]').id,
          phone: text('phone-state'),
          email: text('email-state'),
          channel: el('preview').dataset.channel,
          device: document.querySelector('.device').innerText.trim(),
          shown: el('message').checkVisibility(),
          empty: el('unavailable').checkVisibility(),
          reason: el('empty-note').textContent,
          subject: el('subject').textContent,
          body: el('body').textContent,
          title: text('receipt-title'),
          state: text('state'),
          attempts: text('attempts'),
          confirmed: text('confirmed'),
          trace: [...el('trace').children].map(li => li.innerText),
          first: text('first'),
          rows: [...el('ladder').children].map(li =>
            [...li.querySelectorAll('h3,.result,.delta,dd')].map(cell => cell.innerText),
          ),
        }
      })
      assert.deepEqual(
        actual,
        {
          selected: 1,
          active: key,
          phone: item.phone.state,
          email: item.email.state,
          channel: key,
          device: key === 'phone' ? '模拟锁屏简讯' : '模拟邮件',
          shown: channel.body !== null,
          empty: channel.body === null,
          reason: channel.body === null ? channel.trace.at(-1) : '',
          subject: channel.subject ?? '',
          body: channel.body ?? '',
          title: (key === 'phone' ? '手机' : '邮件') + ' · 委托提醒回执',
          state: channel.state,
          attempts: channel.attempts + ' 次',
          confirmed: channel.confirmedAt ?? '未证实',
          trace: channel.trace,
          first: item.first ?? '送达未证实',
          rows: item.first === null ? unconfirmed : item.id === 'emailOnly' ? fromEmail : fromPhone,
        },
        item.id + ' ' + key,
      )
      if (item.id === 'both') await capture(key)
      if (item.id === 'corrected' && key === 'email') await capture('revoked-mail')
      views++
    }
  }
  await page.locator('summary').press('Enter')
  assert.ok(await page.locator('details').evaluate(d => d.open))
  assert.match(
    await page.locator('details').innerText(),
    /切换渠道、计划预告、后续成交或更正均不改变起点/,
  )
  let layouts = 0
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    for (const width of [320, 353, 375, 430, 560, 561, 768, 769, 928, 929, 1120, 1440]) {
      await page.setViewportSize({ width, height: 850 })
      // DOM-only switches exercise every long and empty template without extra browser tasks.
      const checked = await page.evaluate(() => {
        const select = document.getElementById('scenario')
        const errors = []
        let count = 0
        for (const option of select.options) {
          select.value = option.value
          select.dispatchEvent(new Event('change', { bubbles: true }))
          for (const key of ['phone', 'email']) {
            document.getElementById(key).click()
            const fail = s => errors.push(option.value + ' ' + key + ' ' + s)
            if (document.documentElement.scrollWidth > innerWidth + 1) fail('page')
            for (const item of document.querySelectorAll('body *:not(.sr-only)')) {
              if (item.clientWidth && item.scrollWidth > item.clientWidth + 1)
                fail(item.id || item.className || item.tagName)
            }
            for (const button of document.querySelectorAll('button,select,summary')) {
              const rect = button.getBoundingClientRect()
              if (rect.width < 44 || rect.height < 44) fail('small ' + button.tagName)
            }
            count++
          }
        }
        return { count, errors }
      })
      assert.deepEqual(
        checked.errors,
        [],
        colorScheme + ' ' + width + ' ' + checked.errors.slice(0, 6).join(' / '),
      )
      assert.equal(checked.count, views)
      layouts += checked.count
      if (shots && width === 375 && colorScheme === 'dark') {
        await select.selectOption('emailOnly')
        await capture('mobile-email')
        await select.selectOption('corrected')
        await el('phone').click()
        await capture('mobile-phone')
      }
    }
  }
  assert.deepEqual(issues, [])
  await page.setViewportSize({ width: 320, height: 710 })
  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' })
  await select.selectOption('both')
  await page.getByRole('button', { name: '下一个情景' }).tap()
  assert.equal(await select.inputValue(), 'emailOnly')
  await page.getByRole('button', { name: /手机.*提醒/ }).tap()
  assert.equal(await el('state').innerText(), '未订阅')
  assert.ok(await page.locator('.art').isHidden())
  await page.getByRole('button', { name: /邮件.*提醒/ }).tap()
  assert.equal(await el('confirmed').innerText(), '09:30:40')
  assert.match(await page.getByRole('status').textContent(), /邮件委托提醒已确认.*09:30:40/)
  await el('jump').tap()
  await focus('delay-title')
  await el('back').tap()
  await focus('scenario')
  assert.deepEqual(issues, [])
  console.log(
    JSON.stringify({
      cases: data.cases.length,
      views,
      layouts,
      touch: true,
      forcedColors: true,
      offline: true,
      issues,
    }),
  )
} finally {
  await browser.close()
}
