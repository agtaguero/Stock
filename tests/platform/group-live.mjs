// Exactly two fixed examples, one manual click. Publish only checks and counts.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from '../e2e/fixture.ts'

if (
  process.argv.length !== 2 ||
  process.env.GUANCHAO_APP !== '/opt/guanchao-stock-p1/guanchao-stock-p1' ||
  process.env.GUANCHAO_TEST_CONTAINER === '1' ||
  process.env.GUANCHAO_SHOTS
)
  throw Error('Requires an installed, sandboxed application without screenshots')
const tmp = await mkdtemp(join(tmpdir(), 'stock-group-'))
try {
  const { page, close } = await launch(tmp)
  try {
    const open = page.getByRole('button', { name: /查看真实行情/ })
    const entry = page.getByRole('button', { name: '多股查询' })
    await open.click()
    await entry.click()
    const group = page.getByRole('dialog', { name: '多股查询' })
    const result = group.getByRole('region', { name: '多股查询结果' })
    const codes = ['600667.SH', '000001.SZ']
    const input = group.getByLabel('沪深股票代码', { exact: true })
    await input.fill(codes.join(' '))
    await group.getByRole('button', { name: '一次查询 2 只' }).click()
    await group.locator('.basket-result,[role=alert]').first().waitFor({ timeout: 22000 })
    if (await group.getByRole('alert').count()) throw Error('group')
    const report = await result.evaluate((el, ids) => {
      const rows = Array.from(el.querySelectorAll('li'))
      const matched =
        rows.length === ids.length &&
        rows.every(
          (row, i) =>
            row.querySelector('small')?.textContent === ids[i] &&
            row.querySelector('button')?.getAttribute('aria-label') === ids[i] + ' 查看日线',
        )
      const prices = rows.every(row =>
        /^[\d,]+\.\d{2} 元$/.test(row.querySelector('.basket-last b')?.textContent ?? ''),
      )
      const dates = rows.every(row =>
        /^\d{4}-\d{2}-\d{2}$/.test(row.querySelector('time')?.textContent ?? ''),
      )
      const counts = rows.map(row => Number(/· (\d+) 条/.exec(row.textContent ?? '')?.[1] ?? 0))
      return { matched, prices, dates, counts }
    }, codes)
    if (!report.matched || !report.prices || !report.dates || report.counts.some(n => n === 0 || n > 30))
      throw Error('group')
    await result.locator('.gd-toggle summary').click()
    const compare = result.getByRole('region', { name: '多股逐日对照' })
    const control = compare.getByRole('combobox', { name: '多股对照日期' })
    await control.waitFor()
    const days = await compare.locator('.gd-column').count()
    if (days < 2 || days > 30) throw Error('days')
    const coverage = await compare.evaluate((el, ids) => {
      const columns = Array.from(el.querySelectorAll('.gd-column'))
      const rows = Array.from(el.querySelectorAll('.gd-row'))
      const complete = columns.filter(node => !node.querySelector('[data-state=missing]'))
      const usable = complete.filter(node => !node.querySelector('[data-state=noBase]'))
      const ordered =
        rows.length === ids.length &&
        rows.every((row, i) => row.querySelector('small')?.textContent === ids[i])
      const aligned = columns.every(node => node.querySelectorAll('.gd-swatch').length === ids.length)
      return {
        days: columns.length,
        complete: complete.length,
        comparable: usable.length,
        ordered,
        aligned,
      }
    }, codes)
    if (!coverage.ordered || !coverage.aligned || coverage.complete < 2 || coverage.comparable < 1)
      throw Error('alignment')
    const first = compare.locator('.gd-column').first()
    await first.click()
    if ((await control.inputValue()) !== '0') throw Error('select')
    await first.press('End')
    if ((await control.inputValue()) !== String(days - 1)) throw Error('jump')
    await result.locator('.gd-toggle summary').click()
    await compare.waitFor({ state: 'detached' })
    await result.getByRole('button', { name: codes[0] + ' 查看日线' }).click()
    await page.getByTestId('online-price').waitFor()
    const source = (await page.locator('.online-evidence').textContent()).includes('合查 2 只')
    await page.getByRole('radio', { name: '同日对比' }).click()
    const comparison = page.getByRole('region', { name: '本次查询同日对比' })
    await comparison.getByRole('combobox', { name: '另一只已查询股票' }).waitFor()
    const common = Number(/共同 (\d+) 日/.exec(await comparison.textContent())?.[1] ?? 0)
    await page.keyboard.press('Escape')
    await open.click()
    await entry.click()
    await input.waitFor()
    const cleared = (await input.inputValue()) === '' && (await result.count()) === 0
    console.log(
      'Installed group checks',
      JSON.stringify({ ...report, source, common, coverage, cleared }),
    )
    if (!source || common < 2 || !cleared) process.exitCode = 1
  } finally {
    await close()
  }
} catch {
  console.error('Installed group check failed. No instrument data recorded.')
  process.exitCode = 1
} finally {
  await rm(tmp, { recursive: true, force: true })
}
