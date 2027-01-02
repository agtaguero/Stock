// One explicit page and one manual refresh. Keep prices and dates in the renderer.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from '../e2e/fixture.ts'
import { inspectInterval } from './interval-observe.ts'
import { checkHomeAlert } from './home-check.mjs'
if (
  process.argv.length !== 2 ||
  process.env.GUANCHAO_APP !== '/opt/guanchao-stock-p1/guanchao-stock-p1' ||
  process.env.GUANCHAO_TEST_CONTAINER === '1' ||
  process.env.GUANCHAO_SHOTS
)
  throw Error('Requires an installed, sandboxed application without screenshots')

const tmp = await mkdtemp(join(tmpdir(), 'stock-home-'))
try {
  const { page, close } = await launch(tmp)
  try {
    const codes = ['600667.SH', '000001.SZ']
    const open = page.getByRole('button', { name: /查看真实行情/ })
    await open.click()
    const modal = page.getByRole('dialog', { name: '沪深真实行情' })
    for (const symbol of codes) {
      await modal.getByLabel('沪深股票代码').fill(symbol)
      await modal.getByRole('button', { name: '收藏代码' }).click()
    }
    await page.keyboard.press('Escape')
    const board = page.getByRole('region', { name: '收藏行情' })
    await board.getByText('尚无报价').waitFor()
    const before =
      (await board.locator('time').count()) === 0 && (await board.locator('li').count()) === 2
    if (!before) throw Error('unexpected initial result')
    await board.getByRole('button', { name: '查询本页 2 只' }).click()
    await board.locator('time,[role=alert]').first().waitFor({ timeout: 22000 })
    await checkHomeAlert(board, 'home')
    const items = []
    for (const [index, code] of codes.entries()) {
      const row = board.locator('li').nth(index)
      await row.getByRole('button', { name: code + ' 查看日线' }).press('Enter')
      const chart = board.getByRole('region', { name: code + ' 收藏日线' })
      const plot = chart.getByRole('slider')
      await plot.press('End')
      const check = await board.evaluate((el, i) => {
        const item = el.querySelectorAll('li')[i]
        const top = el.querySelector('figcaption')
        const last = item.querySelector('.wd-price b')?.textContent ?? ''
        const date = item.querySelector('time')?.textContent
        const range = Number(el.querySelector('[role=slider]')?.getAttribute('aria-valuemax'))
        return {
          date:
            /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') && date === top?.querySelector('strong')?.textContent,
          last:
            /^[\d,]+\.\d{2} 元$/.test(last) &&
            Array.from(top?.querySelectorAll('span') ?? []).some(
              v => v.textContent === '最新 ' + last.slice(0, -2),
            ),
          identity: !!el.querySelector('.wd-day')?.textContent.includes('已核市场和代码'),
          bars: range,
        }
      }, index)
      if (!check.date || !check.last || !check.identity || check.bars < 1 || check.bars > 30)
        throw Error('unverified row')
      items.push(check)
    }
    const interval = await inspectInterval(board, codes)
    if (interval.paired !== codes.length) throw Error('missing endpoints')
    const review = board.locator('.wr-review')
    if (await review.count()) throw Error('unexpected earlier record')
    await board.getByRole('button', { name: '刷新本页 2 只' }).click()
    await board.locator('.wr-review,[role=alert]').first().waitFor({ timeout: 22000 })
    await checkHomeAlert(board, 'refresh')
    await review.locator(':scope > summary').press('Enter')
    const groups = review.locator('.wr-symbols button')
    await groups.first().waitFor()
    if ((await groups.count()) !== 2) throw Error('unexpected comparison count')
    const refreshed = []
    for (const [i, code] of codes.entries()) {
      const button = groups.nth(i)
      if (!(await button.textContent())?.startsWith(code)) throw Error('unexpected order')
      await button.press('Enter')
      const totals = review.locator('.wr-count b')
      await totals.first().waitFor()
      const n = (await totals.allTextContents()).map(Number)
      if (
        n.length !== 4 ||
        n.some(k => !Number.isInteger(k) || k < 0 || k > 30) ||
        !n[0] ||
        n[1] + n[2] + n[3] !== n[0]
      )
        throw Error('invalid common day counts')
      const table = review.getByRole('table')
      if ((await table.locator('tbody tr').count()) !== 7) throw Error('missing fields')
      const filter = review.getByRole('checkbox')
      if ((await filter.isChecked()) !== n[1] > 0) throw Error('unexpected initial selector')
      if (n[1] > 0) await filter.uncheck()
      const days = review.getByRole('combobox')
      if ((await days.locator('option').count()) !== n[0]) throw Error('date count')
      await days.selectOption({ index: n[0] - 1 })
      if (!(await table.getAttribute('aria-label'))?.startsWith(await days.inputValue()))
        throw Error('date selection')
      await review.getByText('核对两次查询的时间与来源').click()
      await review.locator('.wr-origin').waitFor()
      const verified = await review.evaluate(
        el =>
          Array.from(el.querySelectorAll('.wr-origin>div')).filter(d =>
            d.textContent?.includes('已核市场和代码'),
          ).length === 2,
      )
      if (!verified) throw Error('unverified group')
      refreshed.push({ common: n[0], changed: n[1], equal: n[2], partial: n[3], verified })
    }
    await board.getByRole('button', { name: '清空报价' }).click()
    await board.getByText('尚无报价').waitFor()
    const cleared = (await board.locator('time,[role=slider],.wr-review,.wi-review').count()) === 0
    await open.click()
    const isolated = (await modal.getByTestId('online-price').count()) === 0
    if (!cleared || !isolated) throw Error('unexpected state')
    console.log(
      'Installed favorites',
      JSON.stringify({ before, items, interval, refreshed, cleared, isolated }),
    )
  } finally {
    await close()
  }
} catch {
  console.error('Installed favorites not verified. No instrument data recorded.')
  process.exitCode = 1
} finally {
  await rm(tmp, { recursive: true, force: true })
}
