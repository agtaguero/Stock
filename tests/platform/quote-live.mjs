// Explicit manual acceptance only. No raw third-party values, screenshots,
// traces, customer profiles, provider overrides, access keys or auto retries.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from '../e2e/fixture.ts'

const market = process.argv[2]
const variant = process.argv[3] ?? 'basis'
if (
  !['basis', 'history', 'both'].includes(variant) ||
  !['SH', 'SZ'].includes(market) ||
  process.env.GUANCHAO_APP !== '/opt/guanchao-stock-p1/guanchao-stock-p1' ||
  process.env.GUANCHAO_TEST_CONTAINER === '1'
)
  throw Error('Requires an installed, sandboxed application and SH or SZ')
const symbol = market === 'SH' ? '600667.SH' : '000001.SZ'
// Log fixed category labels only, never page contents or a network error.
const connectionLabels = [
  '网络已断开',
  '未能解析',
  '隧道连接失败',
  '证书校验',
  '收到响应前中断',
  '未能建立连接',
  '未收到可用响应',
  '读取正文时中断',
  '等待响应超时',
  '读取正文超时',
  '服务拒绝',
  '服务端出错',
]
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
        ...connectionLabels,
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
          calendarShown:
            el.querySelector('.online-evidence')?.textContent.includes('下一计划开市日') &&
            el.querySelector('.online-evidence')?.textContent.includes(today) &&
            el
              .querySelector('.online-price')
              ?.textContent.includes(day === today ? '今日返回价' : '该日返回价'),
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
        !report.calendarShown ||
        (!report.datedToday && !report.warning)
      )
        process.exitCode = 1
      for (const other of variant === 'both' ? [false, true] : [variant === 'history']) {
        await result.getByRole('radio', { name: other ? '日线互核' : '复权核对' }).click()
        const basis = result.getByRole('region', {
          name: other ? '跨服务历史日线互核' : '原价与前复权日线核对',
        })
        await basis.getByRole('button', { name: other ? '查询TickFlow日线' : '查询前复权日线' }).click()
        await basis.locator('.basis-totals,[role=alert]').first().waitFor({ timeout: 20000 })
        if (await basis.getByRole('alert').count()) {
          const warning = await basis.getByRole('alert').first().textContent()
          const category = [
            ...connectionLabels,
            '没有返回',
            '超时',
            '无法连接',
            '未通过检查',
            '取数失败',
            '过于频繁',
            '没有行情',
            '本机时间异常',
          ].find(k => warning?.includes(k))
          console.error('Daily check failed', other ? 'history' : 'basis', category ?? 'unknown')
          process.exitCode = 1
          break
        }
        const check = await result.evaluate((el, headline) => {
          const table = el.querySelector('.basis-check')
          const counts = Array.from(table.querySelectorAll('.basis-totals b'), b =>
            Number(b.textContent),
          )
          const [shared, equal, changed, single] = counts
          const rows = Array.from(table.querySelectorAll('tbody tr'))
          const cutoff = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
          const paired = rows.filter(
            r => r.cells[1].textContent !== '—' && r.cells[2].textContent !== '—',
          )
          const dates = rows.map(r => r.cells[0].textContent)
          const exact = paired.every(r => {
            const [first, second, diff] = Array.from(r.cells)
              .slice(1, 4)
              .map(c => Number(c.textContent.replace('−', '-')))
            return (
              first > 0 &&
              second > 0 &&
              Math.round(first * 1e6) + Math.round(diff * 1e6) === Math.round(second * 1e6)
            )
          })
          return {
            sharedDays: paired.length,
            singleDays: rows.length - paired.length,
            differentDays: changed ?? null,
            aligned:
              counts.length === 4 &&
              shared > 0 &&
              shared <= 30 &&
              shared === paired.length &&
              shared === equal + changed &&
              shared + single === rows.length &&
              dates.every((d, i) => d < cutoff && (!i || d < dates[i - 1])),
            exact: exact && paired.length > 0,
            clockLimited:
              !!table.textContent?.includes('上游独立性待核') &&
              !!table.textContent?.includes('成交时刻'),
            byRequest: !!table.textContent?.includes('未回显代码'),
            originalIntact: el.querySelector('[data-testid=online-price]')?.textContent === headline,
            warning: !!table.querySelector('.online-notice'),
          }
        }, label)
        console.log(market + (other ? ' cross service' : ' price basis'), JSON.stringify(check))
        if (!check.aligned || !check.exact || !check.originalIntact || (other && !check.clockLimited))
          process.exitCode = 1
        if (other && check.aligned) {
          await basis.locator('.activity-check summary').click()
          const scope = basis.getByRole('region', { name: '历史成交量额复核' })
          const dates = scope.getByLabel('量额核对日期')
          await dates.waitFor()
          const count = await dates.locator('option').count()
          const observed = await scope.evaluate(el => {
            const sums = [...el.querySelectorAll('.activity-stats>div')]
            return {
              matches: sums.map(row => Number(row.querySelector('b')?.textContent ?? -1)),
              disclaimer: el.textContent.includes('量额单位待核'),
              detail: el.querySelectorAll('.activity-pair').length === 2,
            }
          })
          const latest = await dates.inputValue()
          if (count > 1) await scope.getByRole('button', { name: '较早一日' }).click()
          const navigated = count === 1 || latest > (await dates.inputValue())
          console.log(
            market + ' installed daily activity',
            JSON.stringify({ count, ...observed, navigated }),
          )
          if (
            count !== check.sharedDays ||
            !observed.detail ||
            !observed.disclaimer ||
            !navigated ||
            observed.matches.length !== 3 ||
            observed.matches.some(v => !Number.isInteger(v) || v < 0 || v > count)
          )
            process.exitCode = 1
        }
      }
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
