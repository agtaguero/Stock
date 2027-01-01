// Exercise the standalone report with Chromium disconnected. No profile or live data.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, mkdir } from 'node:fs/promises'
import { join, resolve, dirname } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'

const filename = resolve(process.argv[2] ?? 'docs/evidence/p19/performance/process-split.html')
const report = await readFile(filename, 'utf8')
const layout = process.argv[3] === '--layout'
assert.ok(!layout || !process.env.GITHUB_ACTIONS, 'CI must open the saved file')
const url = pathToFileURL(filename).href
const scripts = Array.from(report.matchAll(/<script>([\s\S]*?)<\/script>/g))
assert.equal(scripts.length, 1)
const hash = createHash('sha256').update(scripts[0][1]).digest('base64')
assert.ok(report.includes("script-src 'sha256-" + hash + "'"))
for (const name of ['default-src', 'connect-src', 'img-src', 'base-uri', 'form-action'])
  assert.ok(report.includes(name + " 'none'"))
const data = JSON.parse(scripts[0][1].match(/const \{ groups, paired \} = (\{[^\n]+\})/)[1])
const verifyTraces = async (folder, { groups }) => {
  const expected = ['p19-inline', 'p19-native', 'p198-inline', 'p198-native']
  assert.deepEqual(Object.keys(groups).sort(), expected)
  for (const key of expected) {
    const gz = await readFile(join(dirname(filename), folder, key + '.jsonl.gz'))
    const raw = gunzipSync(gz, { maxOutputLength: 4194304 })
    assert.equal(
      createHash('sha256').update(raw).digest('hex'),
      groups[key].digest,
      'Trace does not match ' + folder + '/' + key,
    )
  }
}
await verifyTraces('processes', data)
console.log('Compressed observations match the standalone report')
const shots = process.env.GUANCHAO_SHOTS
if (shots) await mkdir(shots, { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_BIN,
  headless: true,
  args: ['--disable-gpu', '--disable-background-networking', '--num-raster-threads=1'],
})
try {
  const page = await browser.newPage({
    offline: true,
    locale: 'zh-CN',
    hasTouch: true,
    serviceWorkers: 'block',
  })
  const failures = []
  let opened = 0
  page.on('request', req => {
    if (req.url() === url && req.resourceType() === 'document' && req.isNavigationRequest()) opened++
    else failures.push(req.resourceType())
  })
  for (const event of ['download', 'popup', 'pageerror', 'dialog', 'websocket'])
    page.on(event, () => failures.push(event))
  page.on('console', msg => {
    if (msg.type() === 'error') failures.push(msg.text().slice(0, 75))
  })
  page.setDefaultTimeout(6000)
  if (layout) await page.setContent(report)
  else {
    await page.goto(url)
    assert.equal(page.url(), url)
  }
  assert.equal(opened, layout ? 0 : 1)
  await page.evaluate(() => document.fonts.ready)
  assert.equal(await page.locator('a,input,form,iframe,img,link,textarea,object,script[src]').count(), 0)
  for (const summary of await page.locator('summary').all()) await summary.tap()
  assert.equal(await page.locator('details[open]').count(), 2)
  await page.locator('#input').press('ArrowDown')
  assert.equal(await page.locator('#input').inputValue(), 'inline')
  const digests = new Set(Object.values(data.groups).map(run => run.digest))
  assert.equal(digests.size, 4)
  const signed = value => (value === 0 ? '' : value < 0 ? '−' : '+') + Math.abs(value).toFixed(2)
  let total = 0
  for (const [width, colorScheme, zoom] of [
    [1366, 'light', 100],
    [768, 'dark', 130],
    [390, 'light', 100],
    [320, 'dark', 130],
  ]) {
    await page.setViewportSize({ width, height: width > 1024 ? 940 : 844 })
    await page.emulateMedia({ colorScheme })
    await page.evaluate(n => {
      document.documentElement.style.fontSize = n + '%'
    }, zoom)
    for (const mode of ['native', 'inline']) {
      await page.locator('#input').selectOption(mode)
      const pair = ['p19', 'p198'].map(key => data.groups[key + '-' + mode])
      const audit = await page.locator('#audit').textContent()
      for (const point of pair) assert.ok(audit.includes(point.digest))
      for (const percentile of ['median', 'p99', 'max', 'p95']) {
        await page.locator('#percentile').selectOption(percentile)
        const shown = await page.locator('#timing td').allTextContents()
        const expected = [
          'switch_us',
          'first_us',
          'last_us',
          'normal_intervals_us',
          'restart_intervals_us',
        ].flatMap(col => pair.map(p => (p.timing[col][percentile] / 1000).toFixed(2)))
        assert.deepEqual(shown, expected)
      }
      const checks = await page.evaluate(() => {
        const el = id => document.getElementById(id)
        const rows = id => Array.from(el(id).querySelectorAll('td'), n => n.textContent)
        const views = []
        for (const field of el('field').options) {
          el('field').value = field.value
          for (const role of el('role').options) {
            el('role').value = role.value
            el('role').dispatchEvent(new Event('change'))
            const current = el('changes').querySelector('tr[aria-current=true]')
            const overflow = Array.from(
              document.querySelectorAll(
                'html,main,label,article,output,th,td,p,figure,code,summary,details,section',
              ),
            )
              .filter(n => n.clientWidth && n.scrollWidth - n.clientWidth > 1)
              .map(n => [n.tagName, n.id, n.innerText.slice(0, 30)])
            views.push({
              field: field.value,
              role: role.value,
              hours: rows('hours'),
              peaks: rows('peaks'),
              mean: Array.from(current.querySelectorAll('td'), n => n.textContent),
              cards: Array.from(document.querySelectorAll('output'), n => n.textContent),
              outside: Array.from(el('hours').querySelectorAll('i')).some(
                n => n.offsetLeft + n.offsetWidth > n.parentElement.clientWidth + 2,
              ),
              overflow,
              empty: /NaN|undefined|Infinity|null/.test(document.body.innerText),
            })
          }
        }
        return views
      })
      assert.equal(checks.length, 56)
      for (const result of checks) {
        const { field, role } = result
        const values = pair.map(rec => rec.memory[role][field])
        const div = field.endsWith('KiB') ? 1024 : 1
        const unit = div === 1 ? ' 个' : ' MiB'
        const diff = key => {
          const [a, b] = values.map(v => v[key])
          return [a, b, b - a]
        }
        assert.deepEqual(
          result.cards,
          diff('delta').map(n => signed(n / div) + unit),
        )
        assert.deepEqual(
          result.mean,
          diff('sum_delta_30').map(n => signed(n / 30 / div)),
        )
        assert.deepEqual(
          result.hours,
          Array.from({ length: 8 }, (_, i) =>
            values.map(v => signed((v.hourly[i] - v.after_warmup) / div)),
          ).flat(),
        )
        const summaries = [
          'after_warmup',
          'earlier_30',
          'last_30',
          'peak_idle',
          'peak_review',
          'idle_minus_review',
        ]
        assert.deepEqual(
          result.peaks,
          summaries.flatMap(k =>
            values.map(v => (k === 'idle_minus_review' ? signed(v[k] / div) : (v[k] / div).toFixed(2))),
          ),
        )
        assert.deepEqual(
          result.overflow,
          [],
          JSON.stringify({ width, role, field, overflow: result.overflow }),
        )
        assert.equal(result.outside || result.empty, false)
        total++
      }
      if (shots && mode === 'native') {
        await page.locator('#role').selectOption('renderer')
        await page.locator('#field').selectOption('pssKiB')
        await page.evaluate(() => window.scrollTo(0, 0))
        await page.screenshot({ path: join(shots, 'memory-' + width + '.png') })
      }
    }
  }
  assert.equal(opened, layout ? 0 : 1)
  assert.equal(total, 448)
  assert.deepEqual(failures, [])
  console.log(layout ? 'Layout only' : 'Standalone local report opened')
  console.log({ views: total, records: digests.size, externalRequests: 0 })
} finally {
  await browser.close()
}
