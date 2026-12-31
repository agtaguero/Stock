// Load the exact offline document using file://. No running server or real files.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'

const file = 'docs/evidence/p2/book.html'
const url = pathToFileURL(resolve(file)).href
const pageText = await readFile(file, 'utf8')
const template = await readFile('apps/desktop/renderer/quotes/book-template.csv', 'utf8')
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
  for (const event of ['popup', 'download', 'dialog']) page.on(event, () => issues.push(event))
  await page.goto(url)
  assert.deepEqual(issues, [])
  const $ = s => page.locator(s)
  await $('#output').waitFor()
  assert.equal(await $('#template').inputValue(), template)
  const shot = async key => {
    if (shots) await page.screenshot({ path: join(shots, 'book-' + key + '.png') })
  }
  const expected = [
    ['20.45', '20.36', '+0.05', '-0.04'],
    ['20.36', '20.48', '-0.04', '+0.08'],
    ['20.48', null, '+0.08', '无合格报价'],
    [null, null, '计划已失效', '计划已失效'],
  ]
  let checks = 0
  const geometry = async label => {
    const errors = await page.evaluate(() => {
      const problems = []
      if (document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)
        problems.push('page width')
      for (const el of document.querySelectorAll(
        'button,input,summary,select,.reading span,.clocks strong,.choices',
      )) {
        const box = el.getBoundingClientRect()
        if (!box.width || !box.height) continue
        if (box.left < -1 || box.right > innerWidth + 1)
          problems.push('outside ' + el.tagName + ' ' + el.className)
        if (el.matches('button,summary,input,select') && (box.width < 44 || box.height < 44))
          problems.push('small ' + el.tagName + ' ' + el.id)
        if (el.matches('button,.reading span,.clocks strong') && el.scrollWidth > el.clientWidth + 2)
          problems.push('overflow ' + el.tagName + ' ' + el.className)
      }
      return problems
    })
    assert.deepEqual(errors, [], label + ' ' + errors.slice(0, 3).join(' '))
  }
  const widths = [320, 360, 375, 390, 430, 560, 687, 688, 689, 820, 1024, 1366]
  for (const mode of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: mode })
    for (const width of widths) {
      await page.setViewportSize({ width, height: width <= 430 ? 932 : 900 })
      for (let i = 0; i < 4; i++) {
        await $('.choices button').nth(i).tap()
        const facts = await page.evaluate(() => ({
          rows: Array.from(document.querySelectorAll('.reading'), el => [
            el.querySelector('.price')?.lastChild.textContent ?? null,
            el.querySelector('.delta')?.lastChild.textContent ?? el.querySelector('.missed').textContent,
          ]),
          active: Array.from(document.querySelectorAll('[aria-pressed="true"]'), el => el.textContent),
          anchor: document.querySelector('#anchor').textContent,
        }))
        const [phone, email, a, b] = expected[i]
        assert.deepEqual(facts.rows, [
          ['20.40', '0.00'],
          [phone, a],
          [email, b],
        ])
        assert.deepEqual(facts.active, [[1, 5, 15, 30][i] + ' 分钟'])
        assert.ok(facts.anchor.includes('手机 09:30:10 确认'))
        assert.ok(facts.anchor.includes(phone ?? a))
        assert.ok(
          facts.anchor.includes(
            '邮件晚确认 30 秒，' +
              ['候选价低 0.09 元', '候选价高 0.12 元', '无合格报价', '计划已失效'][i],
          ),
        )
        if (i === 0 && (width === 390 || width === 1366)) {
          await page.evaluate(() => scrollTo(0, 0))
          await shot(mode + '-' + width)
        }
        await page.evaluate(() =>
          document.querySelectorAll('details').forEach(el => {
            el.open = true
          }),
        )
        await geometry(mode + ' ' + width + ' ' + i)
        await page.evaluate(() =>
          document.querySelectorAll('details').forEach(el => {
            el.open = false
          }),
        )
        checks++
      }
    }
  }
  await $('#sample').click()
  await $('#output').waitFor()
  await $('#findings summary').nth(1).press('Enter')
  assert.match(await $('#findings details').nth(1).innerText(), /第 5 行/)
  assert.match(await $('#findings details').nth(1).innerText(), /超出限价/)
  await $('#editor summary').click()
  await $('#phone').fill('')
  assert.equal(await $('#output').isVisible(), false)
  await $('#seen').fill('09:31:10')
  await $('#compare').click()
  assert.match(await $('#anchor').textContent(), /20.36 元.*邮件 09:30:40/)
  assert.equal(await $('#anchor small').count(), 0)
  await $('#editor summary').click()
  await $('#phone').fill('09:30:40')
  await $('#compare').click()
  assert.match(await $('#anchor').textContent(), /两路同秒确认/)
  await $('#editor summary').click()
  await $('#email').fill('09:30:10')
  await $('#compare').click()
  assert.match(await $('#anchor').textContent(), /手机晚确认 30 秒，候选价低 0.09 元/)
  assert.equal(await $('.reading').count(), 4)
  assert.match(await $('.reading').last().innerText(), /20.45/)
  const upload = async content =>
    $('#file').setInputFiles({
      name: 'PRIVATE_INPUT.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(content),
    })
  await upload(template.replaceAll('TEST19', '600000.SH').replaceAll('2026-03-27', '2025-03-27'))
  await $('#start').waitFor()
  for (const key of ['start', 'stop', 'limit', 'phone', 'email', 'seen'])
    assert.equal(await $('#' + key).inputValue(), '')
  assert.match(await $('#source').innerText(), /自选文件.*600000.SH/)
  await $('#direction').selectOption('sell')
  await $('#start').fill('09:30:00')
  await $('#stop').fill('09:55:00')
  await $('#limit').fill('20.40')
  await $('#phone').fill('09:23:00')
  await $('#compare').click()
  assert.match(await $('#feedback').innerText(), /早于生效/)
  await $('#phone').fill('')
  await $('#compare').click()
  assert.match(await $('#side').innerText(), /卖出看买一/)
  assert.match(await $('.reading').first().innerText(), /20.50/)
  assert.equal(await $('.missed').count(), 2)
  assert.match(await $('#anchor').innerText(), /送达未证实/)
  await upload('source,account\nPRIVATE_INPUT,PRIVATE_DETAIL')
  await $('#problem').waitFor()
  assert.doesNotMatch(await $('body').innerText(), /PRIVATE|600000.SH/)
  assert.equal(await $('#findings').innerHTML(), '')
  await $('#clear').tap()
  assert.equal(await $('#source').textContent(), '')
  assert.equal(await $('#open').evaluate(el => el === document.activeElement), true)
  // Simulate an input file finishing after a clear, and a page restored from the back/forward cache.
  const delayed = await page.evaluate(async template => {
    let release
    const f = new File([template], 'example.csv')
    const input = document.querySelector('#file')
    const dt = new DataTransfer()
    dt.items.add(f)
    input.files = dt.files
    input.files[0].arrayBuffer = () =>
      new Promise(resolve => {
        release = () => resolve(new TextEncoder().encode(template).buffer)
      })
    input.dispatchEvent(new Event('change'))
    document.querySelector('#clear').click()
    release()
    await new Promise(resolve => setTimeout(resolve, 30))
    return document.querySelector('#source').textContent
  }, template)
  assert.equal(delayed, '')
  await $('#sample').tap()
  await $('#output').waitFor()
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })),
  )
  assert.equal(await $('#phone').inputValue(), '')
  assert.equal(await $('#findings').textContent(), '')
  assert.equal(await $('#file').inputValue(), '')
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0)
  assert.deepEqual(issues, [])
  console.log({
    checks,
    widths: widths.length,
    themes: 2,
    prices: true,
    localFile: true,
    cleared: true,
    requests: 0,
  })
} finally {
  await browser.close()
}
