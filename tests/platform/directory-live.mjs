// One user-selected exchange. Only aggregate counts and checks leave the sandboxed app.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from '../e2e/fixture.ts'

const exchange = process.argv[2]
if (
  process.argv.length !== 3 ||
  !['SH', 'SZ'].includes(exchange) ||
  process.env.GUANCHAO_APP !== '/opt/guanchao-stock-p1/guanchao-stock-p1' ||
  process.env.GUANCHAO_TEST_CONTAINER === '1' ||
  process.env.GUANCHAO_SHOTS
)
  throw Error('Requires an installed, sandboxed application without screenshots')
const tmp = await mkdtemp(join(tmpdir(), 'stock-directory-'))
try {
  const { page, close } = await launch(tmp)
  try {
    const open = page.getByRole('button', { name: /查看真实行情/ })
    await open.click()
    const lookup = page
      .getByRole('dialog', { name: /沪深真实行情/ })
      .getByRole('button', { name: '按名称找代码' })
    await lookup.click()
    const modal = page.getByRole('dialog', { name: '按名称找代码' })
    const venue = exchange === 'SH' ? '沪市' : '深市'
    await modal.getByRole('button', { name: '载入' + venue }).click()
    await modal.locator('.names-count,[role=alert]').first().waitFor({ timeout: 20000 })
    const report = await modal.evaluate((el, market) => {
      const summary = el.querySelector('.names-markets b')?.textContent ?? ''
      const counts = /^(\d+) 条 · 排除 (\d+) 条$/.exec(summary)
      const matched = /^匹配 (\d+) 条$/.exec(el.querySelector('.names-count b')?.textContent ?? '')
      const first = Array.from(el.querySelectorAll('.names-results button span'))
      return {
        market,
        ok: !el.querySelector('[role=alert]'),
        eligible: counts ? Number(counts[1]) : 0,
        excluded: counts ? Number(counts[2]) : null,
        results: !!counts && matched?.[1] === counts[1],
        exchange: first.length > 0 && first.every(n => n.textContent.endsWith('.' + market)),
      }
    }, exchange)
    if (
      !report.ok ||
      !report.results ||
      !report.exchange ||
      report.eligible <= 0 ||
      report.excluded === null
    )
      throw Error('directory')
    const sample = exchange === 'SH' ? '600667.SH' : '000001.SZ'
    await modal.getByLabel('本机搜索简称或代码').fill(sample)
    const match = modal.locator('.names-results button')
    await match.first().waitFor()
    if ((await match.count()) !== 1) throw Error('filtered count')
    await match.first().click()
    const filled = (await page.getByLabel('沪深股票代码').inputValue()) === sample
    const priceAbsent = (await page.getByTestId('online-price').count()) === 0
    await page.keyboard.press('Escape')
    await open.click()
    await lookup.click()
    await modal.getByLabel('本机搜索简称或代码').waitFor()
    const cleared =
      (await modal.getByText('尚未载入').count()) === 2 &&
      (await modal.locator('.names-results').count()) === 0
    console.log('Instrument directory', JSON.stringify({ ...report, filled, priceAbsent, cleared }))
    if (!filled || !priceAbsent || !cleared) process.exitCode = 1
  } finally {
    await close()
  }
} catch {
  console.error('Installed directory check failed. No instrument data recorded.')
  process.exitCode = 1
} finally {
  await rm(tmp, { recursive: true, force: true })
}
