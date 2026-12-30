// Verify the standalone five-date example. The script never opens a page on the network.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'

const file = process.argv[2] ?? 'docs/evidence/p17/gaps.html'
const html = await readFile(file, 'utf8')
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_BIN,
  headless: true,
  args: ['--disable-gpu', '--disable-background-networking'],
})
let views = 0,
  layouts = 0,
  exports = 0
try {
  const context = await browser.newContext({
    offline: true,
    acceptDownloads: true,
    locale: 'zh-CN',
    viewport: { width: 1400, height: 960 },
  })
  const page = await context.newPage()
  page.setDefaultTimeout(4500)
  const issues = []
  page.on('pageerror', e => issues.push(e.message))
  page.on('request', r => issues.push(r.resourceType()))
  page.on('console', m => {
    if (m.type() === 'error') issues.push(m.text().slice(0, 135))
  })
  const el = id => page.locator('#' + id)
  const text = id => el(id).textContent()
  const download = async (id, type, count) => {
    // Pace the sequence of separate user downloads in Chromium.
    await new Promise(done => setTimeout(done, 350))
    const [file] = await Promise.all([page.waitForEvent('download'), el(id).click()])
    assert.equal(file.suggestedFilename(), 'Stock-example-' + type + '.csv')
    const data = await readFile(await file.path(), 'utf8')
    assert.ok(data.startsWith('\uFEFF性质,日期,时段,'))
    const rows = data
      .trim()
      .split('\r\n')
      .slice(1)
      .map(row => row.split(','))
    assert.equal(rows.length, count)
    assert.ok(rows.every(row => row[0] === '虚构样例' && row.length === (id === 'csv' ? 13 : 20)))
    await file.delete()
    exports++
    return rows
  }
  await page.setContent(html)
  const data = JSON.parse(await text('data'))
  assert.ok(data.synthetic && data.gaps.length === 10)
  const checks = data.gaps[0].checks
  assert.ok(checks === 100 || checks === 7200)
  const missing = checks / 20,
    streak = missing - 1
  const sides = ['neither', 'left', 'right']
  const choices = ['两路都缺', 'A 缺', 'B 缺']
  const clock = n => new Date(Date.UTC(2026, 11, 21, 13, 0, n)).toISOString().slice(11, 19)
  for (const day of ['', ...Array.from({ length: 5 }, (_, i) => '2026-12-' + (21 + i))]) {
    await el('day').selectOption(day)
    for (const phase of ['', 'spread', 'cluster']) {
      await el('phase').selectOption(phase)
      const n = (day ? 1 : 5) * (phase ? 1 : 2)
      assert.equal(await text('union'), '99.00%')
      assert.equal(await text('joint'), '99.00%')
      for (const [i, side] of sides.entries()) {
        const button = page.locator('[data-side="' + side + '"]')
        await button.focus()
        await button.press('Enter')
        assert.equal(await button.getAttribute('aria-pressed'), 'true')
        const summary = await text('gap-total')
        assert.ok(summary.startsWith(choices[i]))
        assert.ok(summary.includes('最长 ' + (phase === 'spread' ? 1 : missing) + ' 轮'))
        const list = await page.locator('#gap-list li').allTextContents()
        assert.equal(list.length, n)
        for (const item of list) {
          if (day) assert.ok(item.includes(day))
          if (item.includes('分散')) {
            assert.ok(phase !== 'cluster')
            assert.ok(
              item.includes('最长 1 轮') && item.includes('跨度 0 秒') && item.includes('涉及 5 只'),
            )
          } else {
            assert.ok(phase !== 'spread' && item.includes('集中'))
            assert.ok(item.includes('跨度 ' + streak + ' 秒') && item.includes('涉及 1 只'))
            assert.ok(item.includes('下一次合格 ' + clock(checks / 2 + missing)))
          }
        }
        const bars = await page
          .locator('#gap-list .density')
          .evaluateAll(items =>
            items.map(node =>
              Array.from(node.children).flatMap((s, i) => (s.classList.contains('hit') ? [i] : [])),
            ),
          )
        assert.equal(bars.length, n)
        for (const [idx, hits] of bars.entries()) {
          const spread = list[idx].includes('分散')
          assert.deepEqual(
            hits,
            spread
              ? checks === 100
                ? [0, 20, 40, 60, 80]
                : Array.from({ length: 100 }, (_, i) => i)
              : [50, 51, 52, 53, 54],
          )
        }
        views++
      }
      const gaps = await download('gap-csv', 'gaps', n * 3)
      for (const [i, x] of gaps.entries()) {
        const single = x[2].includes('分散')
        if (day) assert.equal(x[1], day)
        assert.ok(single ? phase !== 'cluster' : phase !== 'spread')
        assert.equal(x[3], choices[i % 3])
        assert.deepEqual(x.slice(4, 16).map(Number), [
          5,
          checks,
          1,
          missing,
          single ? missing : 1,
          single ? 5 : 1,
          1,
          single ? 1 : 0,
          0,
          0,
          single ? 1 : missing,
          single ? missing : 1,
        ])
        assert.deepEqual(
          x.slice(-4),
          single
            ? ['09:30:00', '09:30:00', '0', '09:30:01']
            : [
                clock(checks / 2),
                clock(checks / 2 + streak),
                String(streak),
                clock(checks / 2 + missing),
              ],
        )
      }
      const counts = await download('csv', 'coverage', n)
      for (const row of counts) {
        const valid = checks * 5 - missing
        assert.deepEqual(row.slice(3).map(Number), [checks * 5, valid, 0, 0, missing, valid, 0, 0, 0, 0])
      }
    }
  }
  await el('reset').click()
  assert.equal(await page.locator('#gap-list li').count(), 10)
  assert.equal(await page.locator('[data-side=neither]').getAttribute('aria-pressed'), 'true')
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme })
    for (const width of [320, 360, 375, 390, 430, 540, 680, 681, 768, 790, 791, 960, 1140, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 })
      const errors = await page.evaluate(() => {
        const result = []
        if (document.documentElement.scrollWidth > innerWidth + 1) result.push('page')
        for (const element of document.querySelectorAll(
          '#gaps,#gaps button,#gap-list,#gap-list li,#gap-list li>div,#gap-list small',
        )) {
          if (element.scrollWidth > element.clientWidth + 1) result.push(element.tagName)
        }
        for (const e of document.querySelectorAll('.track i')) {
          const r = e.getBoundingClientRect(),
            p = e.parentElement.getBoundingClientRect()
          if (r.width <= 0 || r.height <= 0 || r.right > p.right + 1 || r.left < p.left - 1)
            result.push('track')
        }
        return result
      })
      assert.deepEqual(errors, [], String(width) + ' ' + errors.join(','))
      layouts++
    }
  }
  assert.deepEqual(issues, [])
  console.log(JSON.stringify({ checks, views, exports, layouts, issues }))
} finally {
  await browser.close()
}
