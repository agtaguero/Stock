import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
const app = process.argv[2]
assert.ok(app?.endsWith('.html'), 'Pass the standalone cash check page.')
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_BIN,
  headless: true,
  args: ['--disable-gpu', '--disable-background-networking'],
})
const issues = []
const context = await browser.newContext({
  offline: true,
  acceptDownloads: false,
  locale: 'zh-CN',
  viewport: { width: 1420, height: 965 },
})
const page = await context.newPage()
page.on('pageerror', e => issues.push(e.message))
page.on('console', m => {
  if (m.type() === 'error') issues.push(m.text().slice(0, 135))
})
page.on('request', r => issues.push(r.resourceType()))
const item = id => page.locator('#' + id)
const txt = id => item(id).textContent()
const value = id => item(id).inputValue()
const state = () => item('status').getAttribute('data-state')
const frame = () =>
  page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
const csv = { name: 'local.csv', mimeType: 'text/csv' }
const test08 = resolve('docs/evidence/p17/examples/08-fictional-reference.csv')
const test09 = resolve('docs/evidence/p17/examples/09-fictional-crosscheck.csv')
page.setDefaultTimeout(4500)
async function fields(d) {
  for (const [id, val] of Object.entries(d)) {
    if (id === 'mode') await item(id).selectOption(val)
    else await item(id).fill(val)
  }
}
async function check(s) {
  await item('confirmed').check()
  await item('check').click()
  assert.equal(await state(), s)
}
async function load(input, present = true) {
  await item('file').setInputFiles(input)
  await page.waitForFunction(() => !document.getElementById('check').disabled)
  assert.equal(await item('details').isVisible(), false)
  assert.equal(await txt('math'), '')
  assert.equal(await item('confirmed').isChecked(), false)
  for (const k of ['old', 'ref', 'end']) {
    assert.equal(await item(k).isEditable(), !present)
    assert.equal(!!(await value(k)), present)
  }
  if (!present) assert.equal(await state(), 'blocked')
}
try {
  await page.setContent(await readFile(app, 'utf8'))
  await frame()
  assert.deepEqual(issues, [])
  await item('example').click()
  assert.equal(await state(), 'match')
  assert.equal(await txt('byFile'), '+1.68%')
  assert.equal(await txt('byClose'), '+0.83%')
  await item('different').click()
  assert.equal(await state(), 'mismatch')
  assert.equal(await txt('delta'), '-0.01')
  assert.equal(await txt('rounded'), '11.91')
  await item('missing').click()
  assert.equal(await state(), 'blocked')
  assert.equal(await txt('rounded'), '')
  await item('example').click()
  for (const f of [test08, test09]) {
    await load(f)
    await check('match')
    assert.match(await txt('scope'), /练习/)
  }
  await load({ ...csv, buffer: Buffer.from([0xff, 0xee]) }, false)
  await load(test08)
  await load({ ...csv, buffer: Buffer.alloc(384 * 1024 + 1) }, false)
  await load(test09)
  await item('ex').fill('2025-12-31')
  assert.equal(await value('old'), '')
  await load(test08, false)
  await item('clear').click()
  await fields({
    code: '300001.SZ',
    notice: '2025-12-24',
    record: '2025-12-29',
    ex: '2025-12-30',
    mode: 'standard',
    ten: '1.35',
  })
  await load(test08)
  await check('mismatch')
  assert.ok(await item('tie').isVisible())
  await item('mode').selectOption('specified')
  assert.equal(await txt('math'), '')
  assert.equal(await value('ten'), '')
  await check('blocked')
  await item('mode').selectOption('other')
  await check('blocked')
  await load({ ...csv, buffer: Buffer.from('invalid') }, false)
  await item('clear').click()
  await fields({
    code: '300001.SZ',
    notice: '2025-12-24',
    record: '2025-12-29',
    ex: '2025-12-30',
    mode: 'specified',
    stated: '0.0674321',
    old: '15.00',
    ref: '14.93',
    end: '15.01',
  })
  await check('match')
  assert.match(await txt('math'), /14\.9325679/)
  await item('stated').fill('0.065')
  assert.equal(await txt('math'), '')
  await check('mismatch')
  assert.ok(await item('tie').isVisible())
  await item('clear').click()
  for (const x of ['code', 'notice', 'record', 'ex', 'ten', 'old', 'ref', 'end', 'stated', 'mode'])
    assert.equal(await value(x), '')
  assert.equal(await item('confirmed').isChecked(), false)
  // Simulate overlapping local reads without any network or external data.
  await item('example').click()
  await page.evaluate(() => {
    const old = File.prototype.arrayBuffer
    File.prototype.arrayBuffer = function () {
      return this.name === 'slow.csv'
        ? new Promise(r => {
            window.complete = () => old.call(this).then(r)
          })
        : old.call(this)
    }
  })
  await item('file').setInputFiles({ ...csv, name: 'slow.csv', buffer: await readFile(test08) })
  await page.waitForFunction(() => document.getElementById('check').disabled)
  await load(test09)
  await page.evaluate(() => window.complete())
  await frame()
  assert.match(await txt('sourceStatus'), /BaoStock/)
  await item('file').setInputFiles({ ...csv, name: 'slow.csv', buffer: await readFile(test08) })
  await item('clear').click()
  await page.evaluate(() => window.complete())
  await frame()
  assert.equal(await value('old'), '')
  for (const width of [320, 360, 390, 426, 480, 620, 768, 900, 902, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 1030 })
    for (const id of ['different', 'missing', 'example']) {
      await item(id).click()
      await page.evaluate(() => scrollTo(0, 0))
      await frame()
      const bad = await page.evaluate(() =>
        [
          document.documentElement.scrollWidth - innerWidth,
          ...Array.from(
            document.querySelectorAll(
              'article,aside,.two,.three,label,input,button,select,.wrap,#status,dd',
            ),
            e => e.scrollWidth - e.clientWidth,
          ),
        ].filter(x => x > 2),
      )
      assert.deepEqual(bad, [], 'overflow ' + width + ' ' + id + ' ' + bad.join('-'))
    }
  }
  await page.emulateMedia({ colorScheme: 'dark' })
  await frame()
  assert.equal(await state(), 'match')

  assert.deepEqual(issues, [])
  console.log(
    '36 layouts, exercise states, 2 file formats, reference check, declared basis, rejected replacements, two concurrent read cases, zero external requests',
  )
} finally {
  if (issues.length) console.log(issues.slice(0, 3))
  await browser.close()
}
