// Explicit manual acceptance only. No raw third-party values, screenshots,
// traces, customer profiles, provider overrides, access keys or auto retries.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from '../e2e/fixture.ts'

const market = process.argv[2]
if (
  !['SH', 'SZ'].includes(market) ||
  process.env.GUANCHAO_APP !== '/opt/guanchao-stock-p1/guanchao-stock-p1' ||
  process.env.GUANCHAO_TEST_CONTAINER === '1'
)
  throw Error('Requires an installed, sandboxed application and SH or SZ')
const symbol = market === 'SH' ? '600667.SH' : '000001.SZ'
const profile = await mkdtemp(join(tmpdir(), 'guanchao-quote-'))
try {
  const { page, close } = await launch(profile)
  try {
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const modal = page.getByRole('dialog', { name: '沪深真实行情' })
    await modal.getByLabel('沪深股票代码').fill(symbol)
    await modal.getByRole('button', { name: '查询行情' }).click()
    await modal.locator('.online-result,[role=alert]').first().waitFor({ timeout: 20000 })
    if (await modal.getByRole('alert').count()) {
      const failure = await modal.getByRole('alert').textContent()
      const category = [
        '过于频繁',
        '超时',
        '无法连接',
        '取数失败',
        '没有返回',
        '没有行情',
        '未通过检查',
      ].find(key => failure?.includes(key))
      console.error('Query failed:', category ?? 'unknown')
      process.exitCode = 1
    } else {
      const result = modal.getByRole('region', { name: symbol + ' 查询结果' })
      await result.getByRole('slider').waitFor()
      const label = await result.getByTestId('online-price').textContent()
      await result.getByRole('radio', { name: '明细' }).click()
      await result.locator('tbody tr').first().waitFor()
      const report = await result.evaluate((el, headline) => {
        const bars = Array.from(el.querySelectorAll('tbody tr'))
        const day = bars[0].cells[0].textContent
        const latest = bars[0].cells[4].textContent
        const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
        return {
          rows: bars.length,
          dateMatches:
            !!day && day <= today && el.querySelector('.online-stamp')?.textContent.includes(day),
          datedToday: day === today,
          priceMatches: latest === headline && Number(latest?.replaceAll(',', '')) > 0,
          dailyOnly:
            el.querySelector('.online-stamp')?.textContent.includes('未提供盘中时刻') &&
            el.querySelector('.online-evidence')?.textContent.includes('仅供个人查阅'),
          basisShown: el.querySelector('.online-evidence')?.textContent.includes('不复权'),
          warning: !!el.querySelector('.online-notice'),
        }
      }, label)
      console.log(market, JSON.stringify(report))
      if (
        !report.rows ||
        report.rows > 30 ||
        !report.dateMatches ||
        !report.priceMatches ||
        !report.dailyOnly ||
        !report.basisShown ||
        (!report.datedToday && !report.warning)
      )
        process.exitCode = 1
    }
  } finally {
    await close()
  }
} catch {
  console.error('Installed application check failed. No response values recorded.')
  process.exitCode = 1
} finally {
  await rm(profile, { recursive: true, force: true })
}
