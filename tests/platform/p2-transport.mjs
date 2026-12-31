// Only a local document and, after an explicit click, its static synthetic EML bytes.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'

const file = resolve(process.argv[2] ?? 'docs/evidence/p2/transport.html')
assert.ok(file.endsWith('.html') && process.argv.length <= 3)
const url = pathToFileURL(file).href
const html = await readFile(file, 'utf8')
const parts = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g))
assert.equal(parts.length, 1)
const script = parts[0][1]
assert.ok(
  html.includes("script-src 'sha256-" + createHash('sha256').update(script).digest('base64') + "'"),
)
for (const k of ['default-src', 'connect-src', 'img-src', 'base-uri', 'object-src', 'form-action']) {
  assert.ok(html.includes(k + " 'none'"))
}
assert.doesNotMatch(
  html,
  /https?:\/\/|__DELIVERY__|localStorage|sessionStorage|indexeddb|navigator\.share|mailto:|window\.open|\bNotification\b/i,
)
const data = JSON.parse(script.match(/const events = (\{[^\r\n]*\})/)[1])
const checks = {
  'M9.1': [10, 41, '09:31:10'],
  'M9.2': [null, 40, null],
  'M9.3': [null, 20, null],
  'M10.1': [null, 41, '09:31:40'],
  'M10.2': [null, 40, null],
  'M10.3': [null, 20, null],
  'W19.1': [null, 40, null],
  'W19.2': [null, 40, null],
}
assert.deepEqual(Object.keys(data), Object.keys(checks))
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
    acceptDownloads: true,
    viewport: { width: 1366, height: 940 },
  })
  page.setDefaultTimeout(8000)
  const issues = []
  const downloads = []
  page.on('request', r => {
    if (r.url() !== url || r.resourceType() !== 'document') issues.push(r.resourceType())
  })
  page.on('download', d => downloads.push(d.suggestedFilename()))
  page.on('pageerror', e => issues.push(e.message.slice(0, 100)))
  page.on('console', m => {
    if (m.type() === 'error') issues.push(m.text().slice(0, 120))
  })
  for (const event of ['popup', 'dialog', 'websocket']) page.on(event, () => issues.push(event))
  await page.goto(url)
  const $ = s => page.locator(s)
  assert.deepEqual(issues, [])
  assert.equal(await $('#pick').inputValue(), 'M10.1')
  await $('#clock').press('ArrowLeft')
  assert.equal(await $('#clock').inputValue(), '40')
  assert.equal(await $('#email .result').innerText(), '服务已受理')
  assert.equal(await $('#lead').innerText(), '等待送达凭证')
  assert.equal(await $('#email a').isVisible(), false)
  await $('#clock').press('ArrowRight')
  assert.equal(await $('#clock').inputValue(), '41')
  assert.deepEqual(await $('#email dd').allInnerTexts(), [
    '09:30:02',
    '09:30:11',
    '09:30:40',
    '09:30:41',
  ])
  await $('#clock').press('Home')
  assert.equal(await $('#clock').inputValue(), '0')
  await $('#clock').press('End')
  assert.equal(await $('#clock').inputValue(), '45')
  await $('.tools button[value="10"]').tap()
  assert.equal(await $('#clock').inputValue(), '10')

  let count = 0
  for (const width of [320, 390, 768, 1366])
    for (const mode of ['light', 'dark']) {
      await page.setViewportSize({ width, height: width >= 768 ? 940 : 845 })
      await page.emulateMedia({ colorScheme: mode })
      for (const [key, expected] of Object.entries(checks)) {
        await $('#pick').selectOption(key)
        const seen = await page.evaluate(
          ({ key, expected }) => {
            let n = 0
            const node = s => document.querySelector(s)
            const clock = node('#clock')
            for (let i = 0; i < 92; i++) {
              const second = i < 46 ? i : 91 - i
              clock.value = String(second)
              clock.dispatchEvent(new Event('input', { bubbles: true }))
              const check = (value, reason) => {
                if (!value) throw new Error([key, second, reason].join(' '))
              }
              for (const [j, name] of ['phone', 'email'].entries()) {
                const after = expected[j] !== null && expected[j] <= second
                const pane = node('#' + name)
                const body = pane.querySelector('.body')
                check(body.hidden === !after, name + ' visibility')
                check(after ? body.textContent.includes(key) : body.textContent === '', name + ' text')
                if (!j) continue
                const link = pane.querySelector('a')
                check(
                  link.hidden === !after && link.hasAttribute('href') === after,
                  'no unconfirmed download',
                )
                const stamps = pane.querySelectorAll('dd')
                if (!after) check(stamps[2].textContent === '—', 'no early delivery clock')
              }
              const lead = node('#lead').textContent
              if (expected[2]) {
                const ready = second >= (expected[0] ?? expected[1])
                check(
                  ready ? lead.includes(expected[2]) : lead === '等待送达凭证',
                  'delay starts only on known evidence',
                )
              } else check(!lead.includes('分钟'), 'no clock for an update')
              if (key === 'M9.1' && second <= 4)
                check(
                  node('#email .result').textContent ===
                    ['已排队', '已排队', '结果未知', '明确失败', '结果未知'][second],
                  'isolated retry',
                )
              if (key.endsWith('.3') || key === 'W19.2')
                check(node('#phone .result').textContent === '未交接', 'no unintended channel')
              if (key === 'W19.1' && second >= 4)
                check(node('#phone .result').textContent.includes('已撤权'), 'revoked')
              if ([0, 3, 10, 40, 41, 45].includes(second)) {
                const overflow = [
                  document.documentElement,
                  ...document.querySelectorAll(
                    'main,.clock,.timebar,.tools,.pane,.body,dd,.eventhead,select,.readout',
                  ),
                ].filter(el => el.scrollWidth - el.clientWidth > 1)
                check(
                  !overflow.length,
                  'overflow ' + overflow.map(el => el.tagName + '.' + el.className).join(','),
                )
              }
              n++
            }
            return n
          },
          { key, expected },
        )
        count += seen
        if (shots && (width === 390 || width === 1366) && key === 'M10.1') {
          await $('.tools button[value="41"]').click()
          await page.evaluate(() => window.scrollTo(0, 0))
          await page.screenshot({
            path: join(shots, 'transport-' + mode + '-' + width + '.png'),
            fullPage: true,
          })
        }
      }
    }
  assert.deepEqual(downloads, [])
  for (const key of Object.keys(checks)) {
    await $('#pick').selectOption(key)
    await $('.tools button[value="41"]').tap()
    const [saved] = await Promise.all([page.waitForEvent('download'), $('#email a').click()])
    assert.equal(saved.suggestedFilename(), 'Guanchao-' + key + '-test.eml')
    const bytes = await readFile(await saved.path())
    assert.deepEqual(bytes, Buffer.from(data[key].eml, 'base64'))
    const raw = bytes.toString('ascii')
    assert.match(raw, /^From: simulator@stock\.invalid\r\nTo: test-box@stock\.invalid\r\n/)
    assert.doesNotMatch(raw, /https?:|Content-Type: text\/html|Bcc:|Cc:/i)
    assert.match(raw, /Content-Type: text\/plain;/i)
    await saved.delete()
  }
  assert.deepEqual(issues, [])
  assert.equal(downloads.length, 8)
  assert.equal(count, 5888)
  console.log(
    'Transport clock',
    count,
    'checks across 8 cases, 4 widths, 2 themes and both directions, 8 explicit EML downloads, 0 network',
  )
} finally {
  await browser.close()
}
