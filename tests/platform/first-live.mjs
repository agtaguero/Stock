// Explicit installed-app check. One query from an empty personal home.
// Verify in the renderer. Neither screen captures nor quotes leave the profile.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from '../e2e/fixture.ts'

const market = process.argv[2]
if (
  process.argv.length !== 3 ||
  !['SH', 'SZ'].includes(market) ||
  process.env.GUANCHAO_APP !== '/opt/guanchao-stock-p1/guanchao-stock-p1' ||
  process.env.GUANCHAO_TEST_CONTAINER === '1' ||
  process.env.GUANCHAO_SHOTS
)
  throw Error('Requires the sandboxed installed app without screenshots and SH or SZ')

const symbol = market === 'SH' ? '600667.SH' : '000001.SZ'
const tmp = await mkdtemp(join(tmpdir(), 'stock-first-'))
try {
  const { page, close } = await launch(tmp)
  try {
    const form = page.getByRole('region', { name: '首页单查' })
    const field = form.getByRole('textbox', { name: '首页沪深股票代码' })
    await field.waitFor()
    if (await field.inputValue()) throw Error('unexpected input')
    await field.fill(symbol.slice(0, 6))
    if (await form.locator('time,[role=slider]').count()) throw Error('unexpected initial result')
    if (market === 'SH') await field.press('Enter')
    else await form.getByRole('button', { name: '首页查价' }).click()
    await form.locator('[role=slider],[role=alert]').first().waitFor({ timeout: 22000 })
    if (await form.getByRole('alert').count()) {
      const message = await form.getByRole('alert').textContent()
      const kind = [
        '超时',
        '过于频繁',
        '拒绝',
        '中断',
        '连接',
        '证书',
        '解析',
        '出错',
        '有误',
        '不符',
      ].find(t => message?.includes(t))
      console.error('First query stopped', kind ?? 'unverified')
      throw Error('no verification')
    }
    const card = form.getByRole('region', { name: symbol + ' 首页报价' })
    const check = await card.evaluate(el => {
      const header = el.querySelector('header')
      const chart = el.querySelector('figcaption')
      const plot = el.querySelector('[role=slider]')
      const price = header?.querySelector('strong')?.textContent ?? ''
      const date = header?.querySelector('time')?.textContent ?? ''
      const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
      const bars = Number(plot?.getAttribute('aria-valuemax'))
      return {
        bars,
        latest: bars === Number(plot?.getAttribute('aria-valuenow')),
        dateMatches:
          /^\d{4}-\d{2}-\d{2}$/.test(date) &&
          date <= today &&
          date === chart?.querySelector('strong')?.textContent,
        datedToday: date === today,
        priceMatches:
          /^[\d,]+\.\d{2} 元$/.test(price) &&
          Number(price.slice(0, -2).replaceAll(',', '')) > 0 &&
          Array.from(chart?.querySelectorAll('span') ?? []).some(
            n => n.textContent === '最新 ' + price.slice(0, -2),
          ),
        dayLabel: header?.textContent.includes(date === today ? '今日返回价' : '该日返回价'),
        dailyOnly: el.textContent.includes('原价日线') && el.textContent.includes('成交时刻待核'),
        codeEcho: el.textContent.includes('已核市场和代码') || el.textContent.includes('仅回显代码'),
        associationShown: /已核市场和代码|仅回显代码|按请求关联，未回显代码/.test(el.textContent),
        sourceWarning: !!el.querySelector('.fq-flags'),
      }
    })
    if (
      !Number.isInteger(check.bars) ||
      check.bars < 1 ||
      check.bars > 30 ||
      !check.latest ||
      !check.dateMatches ||
      !check.priceMatches ||
      !check.dayLabel ||
      !check.dailyOnly ||
      !check.associationShown
    )
      throw Error('invalid chart')
    await form.getByRole('button', { name: '带入代码去详查或收藏' }).click()
    const modal = page.getByRole('dialog', { name: '沪深真实行情' })
    const isolated =
      (await modal.getByLabel('沪深股票代码').inputValue()) === symbol &&
      !(await modal.getByTestId('online-price').count()) &&
      !(await page.locator('.fq-result').count())
    await page.keyboard.press('Escape')
    await field.waitFor()
    const cleared = !(await field.inputValue()) && !(await form.locator('time,[role=slider]').count())
    if (!isolated || !cleared) throw Error('result was retained')
    console.log('Installed first quote', market, JSON.stringify({ ...check, isolated, cleared }))
  } finally {
    await close()
  }
} catch {
  console.error('Installed first quote not verified. No instrument data recorded.')
  process.exitCode = 1
} finally {
  await rm(tmp, { recursive: true, force: true })
}
