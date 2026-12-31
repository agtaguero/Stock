// Load the exact offline document using file://. No running server or real files.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'

const file = 'docs/evidence/p2/cohort.html'
const url = pathToFileURL(resolve(file)).href
const pageText = await readFile(file, 'utf8')
const base = 'docs/evidence/p2/'
const first = await readFile(base + 'cohort-plans.csv')
const second = await readFile(base + 'cohort-prints.csv')
const reference = JSON.parse(await readFile(base + 'cohort.json', 'utf8'))
for (const element of ['script', 'style']) {
  const blocks = Array.from(
    pageText.matchAll(new RegExp('<' + element + '>([\\s\\S]*?)</' + element + '>', 'g')),
  )
  assert.equal(blocks.length, 1)
  const hash = createHash('sha256').update(blocks[0][1]).digest('base64')
  assert.ok(pageText.includes(element + "-src 'sha256-" + hash + "'"))
}
for (const attr of [
  'default-src',
  'connect-src',
  'object-src',
  'frame-src',
  'form-action',
  'base-uri',
  'img-src',
])
  assert.ok(pageText.includes(attr + " 'none'"))
assert.doesNotMatch(pageText, /https?:\/\/|__BUNDLE__|\blocalStorage\b|\bsessionStorage\b/i)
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
    viewport: { width: 1280, height: 920 },
  })
  page.setDefaultTimeout(8000)
  const issues = []
  page.on('request', r => {
    if (r.url() !== url || r.resourceType() !== 'document') issues.push('request ' + r.resourceType())
  })
  page.on('console', m => {
    if (m.type() === 'error') issues.push(m.text().slice(0, 144))
  })
  page.on('pageerror', e => issues.push(e.message))

  for (const event of ['popup', 'dialog']) page.on(event, () => issues.push(event))
  let expectedDownload = false
  page.on('download', () => {
    if (!expectedDownload) issues.push('unexpected download')
  })
  const $ = sel => page.locator(sel)
  const geometry = async label => {
    const mistakes = await page.evaluate(() => {
      const errors = []
      const w = document.documentElement.clientWidth
      if (document.documentElement.scrollWidth > w + 1) errors.push('page width')
      for (const el of document.querySelectorAll(
        'button,summary,select,label.pick,.account,.line,.tick,.tabs,#ledger,.range span,.range strong,.reason span,dd',
      )) {
        const b = el.getBoundingClientRect()
        if (!b.width || !b.height) continue
        const name = el.tagName + ' ' + (el.id || el.className)
        if (b.left < -1 || b.right > w + 1) errors.push('outside ' + name)
        if (el.matches('button,summary,select,label.pick') && (b.width < 43.95 || b.height < 43.95))
          errors.push('tap ' + name)
        if (el.scrollWidth > el.clientWidth + 2) errors.push('overflow ' + name)
      }
      return [...new Set(errors)]
    })
    assert.deepEqual(mistakes, [], label + ' ' + mistakes.join(', '))
  }
  const shot = async name => {
    if (shots) await page.screenshot({ path: join(shots, 'cohort-' + name + '.png') })
  }
  const domTest = process.argv[2] === '--dom'
  const open = () => (domTest ? page.setContent(pageText) : page.goto(url))
  await open()
  assert.deepEqual(issues, [])
  await $('#dashboard').waitFor()
  assert.equal(await $('#score').textContent(), '10 / 20')
  for (const width of [1366, 991, 826, 768, 531, 430, 390, 360, 320]) {
    const scheme = width === 1366 || width === 360 ? 'dark' : 'light'
    await page.emulateMedia({ colorScheme: scheme })
    await page.setViewportSize({ width, height: width > 600 ? 965 : 850 })
    await page.evaluate(() => window.scrollTo(0, 0))
    if ([1366, 390].includes(width)) await shot(scheme + '-' + width)
    await geometry('initial ' + width)
    await $('#detail').evaluate(el => {
      el.open = true
    })
    await $('#import').evaluate(el => {
      el.open = true
    })
    await $('#import details').evaluate(el => {
      el.open = true
    })
    await geometry('details ' + width)
    await page.evaluate(() =>
      document.querySelectorAll('details').forEach(el => {
        el.open = false
      }),
    )
  }
  await page.setViewportSize({ width: 390, height: 850 })
  const entries = await page.evaluate(() => {
    const click = (id, n) => document.getElementById(id).children[n].click()
    const value = id => document.getElementById(id).textContent
    const selected = id =>
      Array.from(document.getElementById(id).children).filter(
        b => b.getAttribute('aria-pressed') === 'true',
      ).length
    const cases = []
    const cap = document.getElementById('capital')
    for (const opt of cap.options) {
      cap.value = opt.value
      cap.dispatchEvent(new Event('change'))
      for (const [ch, mode] of ['both', 'phone', 'email'].entries()) {
        click('mode', ch)
        for (const [k, side] of ['all', 'buy', 'sell'].entries()) {
          click('side', k)
          for (const [i, wait] of [0, 1, 5, 15, 30].entries()) {
            click('ranges', i)
            const detail = document.querySelectorAll('#table .account')[i + 1]
            cases.push({
              capital: Number(cap.value),
              mode,
              side,
              wait,
              counts: Array.from(document.querySelectorAll('#reasons strong')).map(t =>
                Number(t.textContent),
              ),
              score: value('score'),
              n: document.getElementById('plan').options.length,
              amount: detail.children[4].querySelector('span').textContent,
              fees: detail.children[1].querySelector('span').textContent,
              selected: ['mode', 'side', 'ranges'].map(selected),
            })
          }
        }
      }
    }
    return cases
  })
  const money = n =>
    (n / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  assert.equal(entries.length, 180)
  for (const entry of entries) {
    const q = reference.runs.find(
      t =>
        t.capital === entry.capital &&
        t.mode === (entry.wait ? entry.mode : 'both') &&
        t.wait === entry.wait,
    )
    const counts = q.counts[entry.side]
    const n = entry.side === 'all' ? 20 : 10
    assert.deepEqual(entry.counts, counts)
    assert.equal(entry.n, n)
    assert.equal(entry.score, counts[6] + counts[7] + ' / ' + n)
    assert.equal(entry.amount, money(q.final))
    assert.equal(entry.fees, money(q.fees))
    assert.deepEqual(entry.selected, [1, 1, 1])
  }
  if (domTest) {
    await page.goto('about:blank')
    await open()
  } else await page.reload()
  await $('#capital').selectOption('200000')
  await $('#plan').selectOption('6')
  assert.match(await $('#clocks').textContent(), /邮件 · 09:31:40/)
  await $('#detail summary').tap()
  await geometry('clock detail')
  await $('#review').evaluate(el => el.scrollIntoView())
  await shot('clocks-390')
  await $('#ranges button').nth(2).tap()
  assert.match(await $('#clocks').textContent(), /手机 · 09:35:10/)
  await $('#ranges button').nth(1).tap()
  await $('#reasons button').nth(0).tap()
  assert.equal(await $('#plan option').count(), 2)
  await $('#next').focus()
  await page.keyboard.press('Enter')
  assert.equal(await $('#plan').inputValue(), '15')
  await $('#prev').tap()
  assert.equal(await $('#plan').inputValue(), '2')
  assert.deepEqual(
    await $('#ledger dd')
      .allTextContents()
      .then(x => x.slice(0, 3)),
    ['—', '—', '—'],
  )
  await $('#reasons button').nth(8).tap()
  assert.equal(await $('#case').isVisible(), false)
  assert.match(await $('#path').textContent(), /暂无/)
  await $('#clearFilter').tap()
  assert.equal(await $('#plan option').count(), 20)
  await $('#import summary').first().tap()
  for (const [id, name, bytes] of [
    ['getPlans', 'cohort-plans.csv', first],
    ['getTicks', 'cohort-prints.csv', second],
  ]) {
    expectedDownload = true
    const loaded = page.waitForEvent('download')
    await $('#' + id).tap()
    const dl = await loaded
    assert.equal(dl.suggestedFilename(), name)
    assert.deepEqual(await readFile(await dl.path()), bytes)
    expectedDownload = false
  }
  const fake = (buffer, name = 'private-should-never-show.csv') => ({
    name,
    mimeType: 'text/csv',
    buffer,
  })
  const load = async pair => {
    await $('#files').setInputFiles(pair)
    await page.waitForFunction(() => !document.getElementById('source').textContent.includes('…'))
    assert.equal(await $('#files').inputValue(), '')
    assert.ok(!(await $('body').innerText()).includes('private-should-never-show'))
  }
  const mine = Buffer.from(first.toString().replace('P001', 'P813'))
  const values = Buffer.from(second.toString().replaceAll('P001', 'P813'))
  await load([fake(values), fake(mine)])
  await $('#dashboard').waitFor()
  assert.match(await $('#plan').textContent(), /P813/)
  assert.match(await $('#source').textContent(), /本机输入/)
  await $('#import summary').first().tap()
  for (const pair of [
    [fake(first)],
    [fake(second), fake(mine)],
    [fake(Buffer.alloc(262145)), fake(second)],
    [fake(Buffer.from([255])), fake(second)],
    [fake(first, 'test.png'), fake(second)],
    [fake(first), fake(second), fake(second)],
    [fake(first), fake(first)],
    [fake(Buffer.from(first.toString().replace('2030', '<input>'))), fake(second)],
  ]) {
    await load(pair)
    await $('#error').waitFor()
    assert.equal(await $('#dashboard').isVisible(), false)
    assert.equal(await $('#plan option').count(), 0)
    assert.equal(await $('#ledger').textContent(), '')
    assert.equal(await $('#score').textContent(), '')
    assert.ok(!(await $('body').innerHTML()).includes('P813'))
  }
  await load([fake(mine), fake(values)])
  await $('#dashboard').waitFor()
  await $('#reset').tap()
  assert.match(await $('#source').textContent(), /虚构样例/)
  assert.ok(!(await $('body').innerHTML()).includes('P813'))
  // Simulate an outstanding file read followed by a reset. Even a valid,
  // slow input cannot overwrite the user's decision to discard that pair.
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer
    let done
    const block = new Promise(resolve => {
      done = resolve
    })
    window.finishRead = () => {
      File.prototype.arrayBuffer = read
      done()
    }
    File.prototype.arrayBuffer = async function () {
      await block
      return read.call(this)
    }
  })
  await $('#files').setInputFiles([fake(mine), fake(values)])
  await $('#reset').tap()
  await page.evaluate(() => window.finishRead())
  await page.evaluate(
    () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  assert.match(await $('#source').textContent(), /虚构样例/)
  assert.ok(!(await $('body').innerHTML()).includes('P813'))
  await load([fake(mine), fake(values)])
  await $('#dashboard').waitFor()
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })),
  )
  assert.equal(await $('#dashboard').isVisible(), false)
  assert.ok(!(await $('body').innerHTML()).includes('P813'))
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })),
  )
  assert.match(await $('#source').textContent(), /虚构样例/)
  assert.deepEqual(issues, [])
  console.log({
    combinations: entries.length,
    widths: 9,
    templateDownloads: 2,
    badPairs: 8,
    forbiddenRequests: 0,
  })
} finally {
  await browser.close()
}
