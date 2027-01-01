// Explicit installed check only. Three anonymous reads. No screenshots, dates or values.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from '../e2e/fixture.ts'

const venue = process.argv[2]
if (
  process.argv.length !== 3 ||
  !['SH', 'SZ'].includes(venue) ||
  process.env.GUANCHAO_APP !== '/opt/guanchao-stock-p1/guanchao-stock-p1' ||
  process.env.GUANCHAO_TEST_CONTAINER === '1' ||
  process.env.GUANCHAO_SHOTS
)
  throw Error('Requires an installed, sandboxed application without screenshots')

const profile = await mkdtemp(join(tmpdir(), 'stock-close-'))
let stage = 'launch'
try {
  const { page, close } = await launch(profile)
  try {
    const button = (el, name) => el.getByRole('button', { name, exact: true })
    const dlg = name => page.getByRole('dialog', { name })
    const quotes = dlg('沪深真实行情')
    const history = dlg('指数对照')
    const panel = dlg('收盘概览')
    const symbol = venue === 'SH' ? '000001.SH' : '399006.SZ'
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    stage = 'index'
    await button(quotes, '指数对照').click()
    await history.locator('#daily-index').selectOption(symbol)
    await button(history, '查指数').click()
    await history.locator('.daily-evidence,[role=alert]').first().waitFor({ timeout: 20000 })
    if (await history.getByRole('alert').count()) throw Error()
    await page.keyboard.press('Escape')
    await button(quotes, '收盘概览').click()
    for (const [i, label] of ['指数与成交额', '涨跌家数'].entries()) {
      stage = i === 0 ? 'trade' : 'updown'
      await button(panel, '查询' + label).click()
      await panel.locator('.closing-card,[role=alert]').nth(i).waitFor({ timeout: 20000 })
      if (await panel.getByRole('alert').count()) throw Error()
    }
    stage = 'verify'
    await panel.locator('.closing-check summary').click()
    const report = await panel.evaluate((el, code) => {
      const [a, b] = el.querySelectorAll('.closing-card')
      const dates = Array.from(el.querySelectorAll('.closing-date time'), t => t.textContent)
      const points = Array.from(a.querySelectorAll('li'))
      const check = a.querySelector('.closing-check')
      const diffs = Array.from(check.querySelectorAll('[role=listitem]'))
      const [up, flat, down, high, total, low] = Array.from(b.querySelectorAll('dd'), c =>
        Number(c.textContent),
      )
      return {
        dates: dates.length === 2 && dates.every(d => /^\d{4}-\d{2}-\d{2}$/.test(d)),
        separate: el
          .querySelector('.closing-banner')
          .textContent.includes(dates[0] === dates[1] ? '日期相同' : '日期不同'),
        receipts: [a, b].every(card =>
          ['/v1/market-overview', '北京时间发起', '收到', '校验', '未提供可核对的成交时刻'].every(s =>
            card.textContent.includes(s),
          ),
        ),
        units:
          a.querySelector('.closing-stat').textContent.includes('亿元') &&
          Number(a.querySelector('.closing-stat b').textContent) > 0,
        ranges:
          points.length === 3 &&
          points.every(p => {
            const last = Number(p.querySelector('b').textContent)
            const [lo, hi] = Array.from(p.lastElementChild.querySelectorAll('span'), x =>
              Number(x.textContent.slice(2)),
            )
            return lo > 0 && lo <= last && last <= hi
          }),
        counts:
          [up, flat, down, high, total, low].every(n => Number.isSafeInteger(n) && n >= 0) &&
          total > 0 &&
          up + flat + down === total &&
          high <= up &&
          low <= down,
        share: b.querySelector('.closing-stat b').textContent === ((up * 100) / total).toFixed(2) + '%',
        comparison:
          diffs.length === 3 &&
          check.textContent.includes(code) &&
          check.textContent.includes(dates[0]) &&
          diffs.every(row => {
            const [l, r] = Array.from(row.querySelectorAll('span'), c =>
              Math.round(Number(c.textContent.slice(3)) * 10000),
            )
            const delta = Number(row.querySelector('strong').textContent.split(' ')[1])
            return Math.round(delta * 10000) === l - r
          })
            ? 'matched-session'
            : diffs.length === 0 && /只比较两次请求|含旧缓存|没有可对照/.test(check.textContent)
              ? 'unavailable'
              : 'invalid',
      }
    }, symbol)
    await page.keyboard.press('Escape')
    await button(quotes, '收盘概览').click()
    await panel.locator('.closing-start').waitFor()
    report.cleared = (await panel.locator('.closing-card').count()) === 0
    console.log('Installed closing summary', venue, JSON.stringify(report))
    if (!Object.values(report).every(v => v && v !== 'invalid')) process.exitCode = 1
  } finally {
    await close()
  }
} catch {
  console.error('Installed closing summary check failed at ' + stage + '. No data logged.')
  process.exitCode = 1
} finally {
  await rm(profile, { recursive: true, force: true })
}
