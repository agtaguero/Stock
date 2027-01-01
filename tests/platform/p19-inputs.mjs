// Read the local HTML into a fresh, disconnected browser without starting a server.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from '@playwright/test'

const source = process.argv[2] ?? 'docs/evidence/p19/performance.html'
assert.ok(
  source.endsWith('.html') && process.argv.length <= 3,
  'Pass one generated local P1.9 HTML file',
)
const html = await readFile(source, 'utf8')
const blocks = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g))
assert.equal(blocks.length, 1)
assert.doesNotMatch(html, /__SCRIPT_HASH__|__TRIALS__/)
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
  const groups = JSON.parse(blocks[0][1].match(/const batches = (\[.*\])\n/)[1])
  assert.equal(groups.length, 2)
  assert.deepEqual(issues, [])
  assert.ok(await el('report').isVisible(), await el('error').textContent())
  assert.ok(await el('error').isHidden())
  assert.equal(
    await page
      .locator('a,form,iframe,img,script[src],link,textarea,button,[contenteditable],object,embed')
      .count(),
    0,
  )
  assert.equal(await page.locator('input[type=radio]').count(), 4)
  assert.equal(await page.locator('select').count(), 2)
  for (const summary of await page.locator('summary').all()) {
    await summary.press('Enter')
    assert.ok(await summary.evaluate(s => s.parentElement.open))
  }
  await page.getByLabel('原生选择').press('ArrowRight')
  assert.ok(await page.getByLabel('页内构造').isChecked())
  await page.getByLabel('第一轮').press('ArrowRight')
  assert.ok(await page.getByLabel('第二轮').isChecked())
  const toMs = v => (v / 1000).toFixed(2) + ' 毫秒'
  const toMiB = v => (v / 1024).toFixed(1) + ' MiB'
  const hashes = new Set()
  let layouts = 0
  for (const [width, colorScheme] of [
    [1366, 'light'],
    [764, 'dark'],
    [390, 'light'],
    [320, 'dark'],
  ]) {
    await page.setViewportSize({ width, height: width > 800 ? 880 : 768 })
    await page.emulateMedia({ colorScheme })
    for (const [idx, group] of groups.entries()) {
      await page.getByLabel(idx ? '第二轮' : '第一轮').check()
      for (const method of ['native', 'inline']) {
        const name = method === 'native' ? '原生选择' : '页内构造'
        await page.getByLabel(name).check()
        const condition = await el('conditions').textContent()
        assert.ok(condition.includes(name) && condition.includes(idx ? '反序' : '正序'))
        const pair = ['p18', 'p19'].map(v => group[v + '-' + method])
        assert.deepEqual(
          await el('provenance').locator('code').allTextContents(),
          pair.map(r => r.sha256_jsonl),
        )
        for (const r of pair) hashes.add(r.sha256_jsonl)
        for (const metric of ['median', 'p95', 'p99', 'max']) {
          await el('metric').selectOption(metric)
          for (const phase of ['normal', 'restart']) {
            await el('phase').selectOption(phase)
            const probe = await page.evaluate(() => {
              const cells = id =>
                Array.from(document.querySelectorAll('#' + id + ' tbody tr'), tr =>
                  Array.from(tr.querySelectorAll('td'), cell => cell.textContent),
                )
              return {
                speed: cells('speed'),
                cadence: cells('cadence'),
                memory: cells('memory'),
                hours: cells('hourly'),
                highlights: Array.from(
                  document.querySelectorAll('article strong'),
                  el => el.textContent,
                ),
                bars: Array.from(
                  document.querySelectorAll('#bars i'),
                  el => el.getBoundingClientRect().height,
                ),
                long: Array.from(
                  document.querySelectorAll('#positions>div'),
                  el => el.querySelectorAll('li').length,
                ),
                more: document.documentElement.scrollWidth > window.innerWidth,
                empty: /undefined|NaN|Infinity|null/.test(document.body.innerText),
                overflow: Array.from(
                  document.querySelectorAll('article,td,th,section,fieldset,summary,code,p'),
                )
                  .filter(el => el.scrollWidth - el.clientWidth > 1)
                  .map(el => [el.tagName, el.id, el.innerText.slice(0, 30)]),
              }
            })
            assert.deepEqual(probe.overflow, [], width + 'px ' + metric + ' ' + phase)
            assert.equal(probe.empty || probe.more, false)
            assert.deepEqual(
              probe.speed.slice(0, 3),
              ['switch_us', 'first_us', 'last_us'].map(k => pair.map(r => toMs(r[k][metric]))),
            )
            assert.deepEqual(
              probe.highlights,
              probe.speed.slice(0, 3).map(t => t[1]),
            )
            assert.equal(probe.bars.length, 16)
            assert.ok(probe.bars.every(h => h > 0))
            assert.deepEqual(
              probe.hours,
              Array.from({ length: 8 }, (_, i) => pair.map(r => toMiB(r.resources.pssKiB.hourly[i]))),
            )
            assert.deepEqual(
              probe.memory.slice(0, 2),
              ['after_warmup', 'last_30'].map(k => pair.map(r => toMiB(r.resources.pssKiB[k]))),
            )
            const list = pair.map(r => r[phase + '_intervals_us'])
            assert.deepEqual(
              probe.cadence.slice(0, 3),
              ['ticks', 'count', 'missing_count'].map(k => list.map(r => String(r[k]))),
            )
            assert.deepEqual(
              probe.cadence[3],
              list.map(r => toMs(r[metric])),
            )
            assert.deepEqual(
              probe.long,
              list.map(r => Math.min(r.over1250ms, 12)),
            )
            if (shots && idx === 0 && method === 'native' && metric === 'p95' && phase === 'normal')
              await page.screenshot({ path: join(shots, 'inputs-' + width + '.png'), fullPage: true })
            layouts++
          }
        }
      }
    }
  }
  assert.equal(hashes.size, 8)
  assert.deepEqual(issues, [])
  console.log({ layouts, hashes: hashes.size, externalRequests: 0 })
} finally {
  await browser.close()
}
