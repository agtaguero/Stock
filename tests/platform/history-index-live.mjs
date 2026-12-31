// Only two fixed daily series. No screenshots, quote values or dates in the logs.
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
const tmp = await mkdtemp(join(tmpdir(), 'stock-index-'))
try {
  const { page, close } = await launch(tmp)
  try {
    const open = page.getByRole('button', { name: /查看真实行情/ })
    const entry = page.getByRole('button', { name: '指数对照' })
    const modal = page.getByRole('dialog', { name: '指数对照' })
    const input = modal.locator('#daily-stock')
    const chart = modal.getByRole('region', { name: '历史日线对照' })
    await open.click()
    await entry.click()
    await input.fill(venue === 'SH' ? '600667' : '000001')
    await modal.locator('#daily-index').selectOption(venue === 'SH' ? '000001.SH' : '399006.SZ')
    const wait = async n => {
      await modal.locator('.daily-evidence,[role=alert]').nth(n).waitFor({ timeout: 20000 })
      if (await modal.getByRole('alert').count()) throw Error('daily')
    }
    await modal.getByRole('button', { name: '查指数' }).click()
    await wait(0)
    const single = (await chart.locator('.session-readout').count()) === 1
    await modal.getByRole('button', { name: '查个股' }).click()
    await wait(1)
    const result = await modal.evaluate(el => {
      const labels = Array.from(el.querySelectorAll('.daily-evidence strong'))
      const counts = labels.map(node => Number(/^(\d+) 条$/.exec(node.textContent)?.[1] ?? 0))
      const rows = Array.from(el.querySelectorAll('.session-readout small'))
      const text = el.querySelector('.session-coverage')?.textContent ?? ''
      const days = Number(/共同 (\d+) 日/.exec(text)?.[1] ?? 0)
      return {
        counts,
        days,
        units:
          rows.length === 2 &&
          /[\d,]+\.\d{2} 元/.test(rows[0].textContent) &&
          /\d+\.\d{3} 点/.test(rows[1].textContent),
      }
    })
    await chart.getByRole('radio', { name: '近 20 日' }).click()
    const period = (await chart.textContent()).includes('选中 20 个共同日期')
    // Reuse both replies. Do not log the instrument, a date, a price or a screenshot.
    const candles = []
    const pane = modal.getByRole('region', { name: '历史 K 线', exact: true })
    for (const label of ['个股 K 线', '指数 K 线']) {
      await modal.getByRole('radio', { name: label, exact: true }).click()
      for (const step of ['日 K', '周 K', '月 K']) {
        await pane.getByRole('radio', { name: step, exact: true }).click()
        const field = pane.getByRole('slider', { name: '历史 K 线位置' })
        await field.waitFor()
        const check = await pane.evaluate(el => {
          const match = /日线核对 (\d+) 日 · 已画 (\d+) 格 · 留空 (\d+) 格/.exec(
            el.querySelector('[role=status]')?.textContent ?? '',
          )
          return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : []
        })
        if (
          check.length !== 3 ||
          check[0] < result.days ||
          check[0] > 250 ||
          check[1] < 1 ||
          check[1] > check[0] ||
          check[1] + check[2] !== Number(await field.getAttribute('max'))
        )
          throw Error('candle count')
        if (step === '日 K') {
          const text = await field.getAttribute('aria-valuetext')
          const pattern = label === '个股 K 线' ? /[\d,]+\.\d{2} 元/g : /\d+\.\d{3} 点/g
          if (check[1] !== check[0] || text?.match(pattern)?.length !== 4) throw Error('units')
        }
        candles.push(check)
      }
    }
    await modal.getByRole('radio', { name: '收盘对照', exact: true }).click()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await open.click()
    await entry.click()
    await input.waitFor()
    const cleared = !(await input.inputValue()) && (await chart.count()) === 0
    console.log(
      'Installed index history',
      JSON.stringify({ venue, single, ...result, period, candles, cleared }),
    )
    if (
      !single ||
      !period ||
      !cleared ||
      !result.units ||
      result.days < 20 ||
      result.counts.length !== 2 ||
      result.counts.some(n => n < result.days || n > 250)
    )
      process.exitCode = 1
  } finally {
    await close()
  }
} catch {
  console.error('Installed historical chart failed. No instrument data recorded.')
  process.exitCode = 1
} finally {
  await rm(tmp, { recursive: true, force: true })
}
