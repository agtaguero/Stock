// Manual check of one anonymous aggregate. Never log counts, raw text, page images or profiles.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from '../e2e/fixture.ts'

if (
  process.argv.length !== 2 ||
  process.env.GUANCHAO_APP !== '/opt/guanchao-stock-p1/guanchao-stock-p1' ||
  process.env.GUANCHAO_TEST_CONTAINER === '1'
)
  throw Error('Requires an installed, sandboxed application')

const profile = await mkdtemp(join(tmpdir(), 'guanchao-breadth-'))
try {
  const { page, close } = await launch(profile)
  try {
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const dialog = page.getByRole('dialog', { name: '沪深真实行情' })
    await dialog.getByRole('button', { name: '查询市场涨跌' }).click()
    const area = dialog.getByRole('region', { name: '市场涨跌分布' })
    await area.locator('dl,[role=alert]').first().waitFor({ timeout: 20000 })
    const report = await area.evaluate(el => {
      const names = Array.from(el.querySelectorAll('dt'), n => n.textContent)
      const cells = Array.from(el.querySelectorAll('dd'), n => Number(n.textContent))
      const [up, flat, down, high, suspended, low] = cells
      const total = up + flat + down
      return {
        ok: !el.querySelector('[role=alert]'),
        shape: names.join(',') === '上涨,平盘,下跌,涨停,停牌,跌停' && cells.length === 6,
        counts:
          cells.every(n => Number.isSafeInteger(n) && n >= 0) &&
          total > 0 &&
          high <= up &&
          low <= down &&
          suspended >= 0,
        ratio:
          total > 0 &&
          el.querySelector('.breadth-head strong')?.textContent ===
            (Math.round((10000 * up) / total) / 100).toFixed(2) + '%',
        noClock:
          !!el.textContent?.includes('行情日期与时刻待核') && !!el.textContent?.includes('本机接收'),
        scope: !!el.textContent?.includes('仅供个人查阅'),
      }
    })
    console.log('Market breadth', JSON.stringify(report))
    if (!Object.values(report).every(Boolean)) process.exitCode = 1
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    if (await area.count()) process.exitCode = 1
  } finally {
    await close()
  }
} catch {
  console.error('Installed market breadth check failed. No response values recorded.')
  process.exitCode = 1
} finally {
  await rm(profile, { recursive: true, force: true })
}
