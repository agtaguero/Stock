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
  const layout = process.argv[2] === '--layout'
  assert.ok(!layout || !process.env.GITHUB_ACTIONS)
  if (layout) await page.setContent(pageText)
  else await page.goto(url)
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
  let proofChecks = 0
  let clockChecks = 0
  const geometry = async label => {
    const errors = await page.evaluate(() => {
      const problems = []
      if (document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)
        problems.push('page width')
      for (const el of document.querySelectorAll(
        'button,input:not([type=checkbox]),.proof-toggle,summary,select,.reading span,.clocks strong,.choices',
      )) {
        const box = el.getBoundingClientRect()
        if (!box.width || !box.height) continue
        if (box.left < -1 || box.right > innerWidth + 1)
          problems.push('outside ' + el.tagName + ' ' + el.className)
        if (
          el.matches('button,summary,input,select,.proof-toggle') &&
          (box.width < 44 || box.height < 44)
        )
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
      await $('#late').tap()
      await $('#output').waitFor()
      for (const [i, via, from] of [
        [0, '邮件', '09:31:40'],
        [1, '手机', '09:35:10'],
        [2, '手机', '09:45:10'],
        [3, '手机', '10:00:10'],
      ]) {
        await $('.choices button').nth(i).tap()
        const label = await $('#anchor').textContent()
        assert.ok(label.includes(via + ' ' + from + ' 起算'))
        assert.ok(label.includes(['20.36 元', '20.36 元', '20.48 元', '计划已失效'][i]))
        if (i === 0 && (width === 390 || width === 1366)) {
          await page.evaluate(() => scrollTo(0, 0))
          await shot('proof-' + mode + '-' + width)
        }
        await $('#editor summary').tap()
        await geometry(mode + ' proof ' + width + ' ' + i)
        await $('#editor summary').tap()
        proofChecks++
      }
      await $('#offsets summary').tap()
      await $('#bands>div').first().waitFor()
      assert.equal(await $('#p-offset').inputValue(), '1')
      for (const [i, count, value] of [
        [0, 1, '20.36 元'],
        [1, 2, '20.48 元'],
        [2, 2, '无合格报价'],
        [3, 1, '计划已失效'],
      ]) {
        await $('.choices button').nth(i).tap()
        assert.equal(await $('#bands>div').count(), count)
        assert.equal(await $('#bands strong').last().textContent(), value)
        if (i === 1) {
          assert.match(await $('#bands').textContent(), /09:35:09 至 09:35:10/)
          if ((mode === 'light' && width === 390) || (mode === 'dark' && width === 1366)) {
            await $('#offsets').evaluate(el => el.scrollIntoView({ block: 'center' }))
            await shot('offset-' + mode + '-' + width)
          }
        }
        await geometry(mode + ' offset ' + width + ' ' + i)
        clockChecks++
      }
      await $('.choices button').nth(1).tap()
      await $('#p-offset').selectOption('0')
      assert.match(await $('#offset-readout').textContent(), /结果一致/)
      await $('#p-offset').selectOption('60')
      await $('#e-offset').selectOption('60')
      assert.match(await $('#offset-readout').textContent(), /手机、邮件、双路同刻/)
      await $('#offset-source').selectOption('email')
      assert.match(await $('#p-span').textContent(), /未参与/)
      assert.match(await $('#e-span').textContent(), /09:30:00 至 09:30:41/)
      await $('#offset-source').selectOption('none')
      assert.equal(await $('#bands').textContent(), '')
      assert.match(await $('#offset-readout').textContent(), /无有效回执/)
      await $('#sample').tap()
      await $('#output').waitFor()
      assert.equal(await $('#offsets').isVisible(), false)
      assert.equal(await $('#offset-readout').textContent(), '')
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
  await $('#late').tap()
  await $('#output').waitFor()
  await $('#editor summary').tap()
  await $('#offsets summary').tap()
  await $('#bands>div').first().waitFor()
  await $('#cut').fill('09:31:30')
  assert.equal(await $('#bands').textContent(), '')
  assert.equal(await $('#findings').textContent(), '')
  await $('#seen').fill('09:31:31')
  await $('#compare').tap()
  assert.match(await $('#anchor').textContent(), /等待中.*邮件 09:31:40.*截至 09:31:30/)
  assert.match(await $('#output').textContent(), /未获证/)
  assert.doesNotMatch(await $('#output').textContent(), /09:32:00|20\.36|本人查看以手记/)
  assert.equal(await $('.reading').count(), 3)
  await $('#editor summary').tap()
  await $('#phone-proof').fill('09:30:09')
  await $('#compare').tap()
  assert.match(await $('#feedback').textContent(), /获证不能早于送达/)
  await $('#prove').uncheck()
  await $('#prove').check()
  for (const key of ['phone-proof', 'email-proof', 'cut'])
    assert.equal(await $('#' + key).inputValue(), '')
  await $('#compare').tap()
  assert.match(await $('#anchor').textContent(), /送达未证实/)
  await $('#late').tap()
  await $('#output').waitFor()
  const upload = async content =>
    $('#file').setInputFiles({
      name: 'PRIVATE_INPUT.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(content),
    })
  await upload(template.replaceAll('TEST19', '600000.SH').replaceAll('2026-03-27', '2025-03-27'))
  await $('#start').waitFor()
  assert.equal(await $('#prove').isChecked(), false)
  assert.equal(await $('#late').isVisible(), false)
  for (const key of [
    'start',
    'stop',
    'limit',
    'phone',
    'email',
    'seen',
    'phone-proof',
    'email-proof',
    'cut',
  ])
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
  assert.equal(await $('#bands').textContent(), '')
  assert.equal(await $('#offset-readout').textContent(), '')
  assert.equal(clockChecks, 96)
  if (!layout) assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0)
  assert.deepEqual(issues, [])
  console.log({
    checks,
    widths: widths.length,
    themes: 2,
    prices: true,
    proofChecks,
    clockChecks,
    localFile: !layout,
    cleared: true,
    requests: 0,
  })
} finally {
  await browser.close()
}
