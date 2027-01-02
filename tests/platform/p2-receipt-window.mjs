// Read the exact offline page, without giving the exercise access to a network or a profile.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium, expect, firefox } from '@playwright/test'

const file = resolve('docs/evidence/p2/receipt-window.html')
const url = pathToFileURL(file).href
const body = await readFile(file, 'utf8')
for (const tag of ['script', 'style']) {
  const blocks = Array.from(body.matchAll(new RegExp('<' + tag + '>([\\s\\S]*?)</' + tag + '>', 'g')))
  assert.equal(blocks.length, 1)
  const sha = createHash('sha256').update(blocks[0][1]).digest('base64')
  assert.ok(body.includes(tag + "-src 'sha256-" + sha + "'"))
}
for (const rule of [
  'default-src',
  'connect-src',
  'img-src',
  'object-src',
  'base-uri',
  'worker-src',
  'frame-src',
  'form-action',
]) {
  assert.ok(body.includes(rule + " 'none'"))
}
assert.doesNotMatch(
  body,
  /https?:\/\/|__WINDOW_DATA__|localStorage|sessionStorage|indexedDB|\bfetch\b|WebSocket|sendBeacon|XMLHttpRequest|<iframe\b|<input\b/i,
)
const content = process.argv[2] === '--content'
const gecko = process.argv[2] === '--firefox'
assert.deepEqual(process.argv.slice(2), content ? ['--content'] : gecko ? ['--firefox'] : [])
assert.ok(!content || !process.env.GITHUB_ACTIONS, 'CI must open the file on disk')
const shots = process.env.GUANCHAO_SHOTS
if (shots) await mkdir(shots, { recursive: true })
const browser = gecko
  ? await firefox.launch({ headless: true })
  : await chromium.launch({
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
    hasTouch: true,
    locale: 'zh-CN',
    offline: true,
    serviceWorkers: 'block',
  })
  console.log('receipt-window browser', browser.browserType().name(), browser.version())
  const errors = []
  let documents = 0
  page.on('request', r => {
    if (r.url() === url && r.resourceType() === 'document') documents++
    else errors.push(r.resourceType())
  })
  for (const event of ['download', 'dialog', 'popup', 'websocket', 'worker'])
    page.on(event, () => errors.push(event))
  page.on('pageerror', e => errors.push(e.message.slice(0, 100)))
  page.on('console', m => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 120))
  })
  page.setDefaultTimeout(8000)
  const $ = sel => page.locator(sel)
  const choose = (id, n) => $('#' + id).selectOption(String(n))
  const press = (group, n) =>
    $('#' + group + ' button')
      .nth(n)
      .tap()
  const result = async (code, start) => {
    await expect($('#exercise')).toBeVisible()
    await expect($('#answer')).toHaveAttribute('data-code', code)
    if (start) await expect($('#ready')).toHaveText(start)
    for (const id of ['stages', 'channels', 'rows'])
      await expect($('#' + id + ' [aria-pressed=true]')).toHaveCount(1)
  }
  const fits = async () => {
    const broken = await page.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll(
          'body,main,nav,section,button,dl,dd,.card,.controls,.rows,.results,.segment,.table-head,#parts,li,.columns',
        ),
      ]
        .filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
        .map(el => [el.id || el.className || el.tagName, el.scrollWidth, el.clientWidth]),
    )
    assert.deepEqual(broken, [])
  }
  async function checkDocument() {
    assert.equal(page.url(), content ? 'about:blank' : url)
    // Local files need not generate a network event in Firefox. Verify their
    // payloads directly as well as rejecting requests for any other location.
    if (gecko) assert.ok(documents === 0 || documents === 1)
    else assert.equal(documents, content ? 0 : 1)
    for (const tag of ['script', 'style']) {
      const embedded = await $(tag).textContent()
      assert.ok(
        embedded && body.includes('<' + tag + '>' + embedded + '</' + tag + '>'),
        'Unexpected ' + tag + ' contents',
      )
    }
  }
  if (content) await page.setContent(body)
  else await page.goto(url)
  await checkDocument()
  assert.deepEqual(errors, [])
  await expect($('#failure')).toBeHidden()
  await expect($('#pending')).toBeHidden()
  await expect($('#order option')).toHaveCount(24)
  await expect($('#rows button')).toHaveCount(5)
  await expect($('#checked')).toContainText('604,800')
  for (const [width, colorScheme] of [
    [1366, 'light'],
    [390, 'dark'],
    [825, 'light'],
    [768, 'dark'],
    [320, 'light'],
  ]) {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme })
    await $('#reset').click()
    await result('filled', '09:31:14')
    await expect($('#available')).toHaveText('09:31:20')
    await fits()
    if (shots && [1366, 390].includes(width))
      await page.screenshot({
        path: join(shots, (gecko ? 'receipt-window-firefox-' : 'receipt-window-') + width + '.png'),
        fullPage: true,
      })
    await press('examples', 1)
    await result('not_after_activation', '09:31:15')
    await expect($('#reason')).toContainText('都在 09:31:15')
    await press('examples', 2)
    await result('stale', '09:31:14')
    await expect($('#available')).toHaveText('09:31:20.000001')
    await fits()
    await press('examples', 3)
    await result('unproved', '未确认')
    await expect($('#ph')).toHaveText('09:31:15 获证')
    await expect($('#em')).toHaveText('仅受理')
    await expect($('#parts li.seen')).toHaveCount(3)
    await press('channels', 2)
    await result('not_after_activation', '09:31:15')
    await press('stages', 0)
    await result('unproved', '未确认')
    await press('rows', 0)
    await result('filled', '09:30:00')
    await press('rows', 4)
    await result('unproved', '未确认')
    await press('stages', 4)
    await result('expired_plan', '10:00:10')
    if (width <= 820) {
      await $('#back').tap()
      await expect($('#answer')).toBeFocused()
      await expect($('#result')).toBeInViewport()
    }
    await fits()
  }
  await $('#reset').focus()
  await page.keyboard.press('Enter')
  await result('filled', '09:31:14')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Space')
  await result('not_after_activation', '09:31:15')
  await $('#reset').click()
  for (const [n, code] of [
    'filled',
    'insufficient_evidence',
    'insufficient_evidence',
    'unknown',
    'halted',
    'no_lot',
    'outside_limit',
  ].entries()) {
    await choose('kind', n)
    await result(code)
  }
  await choose('kind', 0)
  await choose('event', 6)
  await choose('delay', 2)
  await result('filled')
  await expect($('#available')).toHaveText('09:54:59.999999')
  await choose('delay', 3)
  await result('expired')
  await expect($('#available')).toHaveText('09:55:00')
  await choose('event', 7)
  await choose('delay', 1)
  await result('expired')
  await choose('delay', 0)
  await result('filled')
  await choose('event', 3)
  await choose('delay', 5)
  await result('stale')
  await $('#reset').click()
  await $('summary').tap()
  await expect($('#checked')).toBeVisible()
  await fits()
  // All 24 real selector values, every prefix in reverse order, no state from future receipts.
  const dom = await page.evaluate(() => {
    const byId = id => document.getElementById(id)
    const pick = (key, i) => byId(key).children[i].click()
    const times = t => (t === null ? '未确认' : new Date((34200 + t) * 1000).toISOString().slice(11, 19))
    const indexed = []
    let cells = 0
    for (let index = 0; index < 24; index++) {
      const menu = byId('order')
      menu.selectedIndex = index
      menu.dispatchEvent(new Event('change', { bubbles: true }))
      const seq = Array.from(byId('parts').children, li =>
        ['手机受理', '手机证明', '邮件受理', '邮件证明'].indexOf(li.firstChild.textContent),
      )
      indexed.push(seq.join(''))
      for (let n = 4; n >= 0; n--) {
        pick('stages', n)
        const prefix = seq.slice(0, n)
        for (let c = 0; c < 3; c++) {
          pick('channels', c)
          const bases = [0, 1].filter(
            i => (c === 2 || i === c) && prefix.includes(i * 2) && prefix.includes(i * 2 + 1),
          )
          for (const [r, wait] of [0, 60, 300, 900, 1800].entries()) {
            const eligible = bases.map(i =>
              Math.max(
                wait + [10, 40][i],
                [45, 74, 75, 100][Math.max(prefix.indexOf(i * 2), prefix.indexOf(i * 2 + 1))],
              ),
            )
            const start = r === 0 ? 0 : eligible.length ? Math.min(...eligible) : null
            const reason =
              start === null
                ? '未获证'
                : start >= 1500
                  ? '已失效'
                  : start >= 75
                    ? '未过起点'
                    : '模拟 100 股'
            const row = byId('rows').children[r].children
            if (
              row[1].textContent !== times(start) ||
              row[2].textContent !== reason ||
              byId('exercise').hidden
            )
              throw Error('wrong prefix / transition')
            cells++
          }
        }
      }
    }
    return [cells, new Set(indexed).size, indexed[0], indexed.at(-1)]
  })
  assert.deepEqual(dom, [1800, 24, '0123', '3210'])
  await $('#reset').click()
  await result('filled', '09:31:14')
  await page.setViewportSize({ width: 390, height: 900 })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '20px'
  })
  await press('examples', 2)
  await fits()
  await page.emulateMedia({ forcedColors: 'active' })
  await fits()
  await page.emulateMedia({ forcedColors: 'none' })
  await $('#reset').click()
  // Independent, in-memory negative controls. Never edit the file or its CSP.
  const rejected = await page.evaluate(() => {
    const changes = [
      d => d.slots[2]++,
      d => d.ages[3]++,
      d => d.events[1]--,
      d => d.orders.pop(),
      d => d.orders[0].order.reverse(),
      d => d.orders[0].cuts[2][0][1]++,
      d => (d.grid[0][1][0] = 0),
      d => d.grid[0][1].pop(),
      d => d.counts[0]++,
      d => d.codes.reverse(),
      d => d.kinds.reverse(),
    ]
    return changes.map(change => {
      const d = structuredClone(sample)
      change(d)
      try {
        verify(d)
        return false
      } catch (err) {
        return err.message === '本机复核不一致'
      }
    })
  })
  assert.deepEqual(rejected, Array(11).fill(true))
  await page.evaluate(() => {
    sample.orders[0].cuts[4][2][1]++
  })
  await press('rows', 1)
  await expect($('#failure')).toBeVisible()
  await expect($('#exercise')).toBeHidden()
  assert.deepEqual(errors, [])
  await checkDocument()
  console.log(
    gecko ? 'receipt-window-firefox:' : 'receipt-window:',
    content ? 'content' : 'file',
    '604800 conditions, 1800 visible cells, 5 widths, 12 rejected changes, 0 external requests',
  )
} finally {
  await browser.close()
}
