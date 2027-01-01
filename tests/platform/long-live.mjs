// Opt in for two anonymous historical queries, plus three two-day queries only with compare.
// Only aggregate checks leave the test. Never log provider errors or quote data.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from '../e2e/fixture.ts'
import { inspectLongRatios } from './long-ratios.ts'

import { inspectBasis } from './inspect-basis.mjs'

const compare = process.argv.length === 4 && process.argv[3] === 'compare'
const venue = process.argv[2]
if (
  (!compare && process.argv.length !== 3) ||
  !['SH', 'SZ'].includes(venue) ||
  process.env.GUANCHAO_APP !== '/opt/guanchao-stock-p1/guanchao-stock-p1' ||
  process.env.GUANCHAO_TEST_CONTAINER === '1' ||
  process.env.GUANCHAO_SHOTS
)
  throw Error('Requires an installed, sandboxed application without screenshots')
const tmp = await mkdtemp(join(tmpdir(), 'stock-long-'))
let stage = 'launch'
try {
  const { page, close } = await launch(tmp)
  try {
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    await page.getByRole('button', { name: '千日行情', exact: true }).click()
    const modal = page.getByRole('dialog', { name: '千日行情' })
    const input = modal.locator('#long-code')
    const radio = name => modal.getByRole('radio', { name, exact: true })
    const button = name => modal.getByRole('button', { name, exact: true })
    const pane = modal.getByRole('region', { name: '历史 K 线', exact: true })
    const pair = modal.getByRole('region', { name: '两种价格同日对照' })
    const slider = pair.getByRole('slider', { name: '同日价格位置' })
    const alert = modal.getByRole('alert')
    await input.fill(venue === 'SH' ? '600667' : '000001')
    for (const [name, view] of [
      ['原价', pane],
      ['比例前复权', pair],
    ]) {
      stage = name
      await button('查询' + name).click()
      // The clock warning can be transient until the next renderer tick.
      await view.waitFor({ timeout: 22000 })
      if (await alert.isVisible()) throw Error('invalid reply')
    }
    stage = 'pair'
    const match = /全段共同 (\d+) 日 · 仅原价 (\d+) 日 · 仅复权 (\d+) 日 · 均缺 (\d+) 日/.exec(
      await pair.getByRole('status').innerText(),
    )
    if (!match) throw Error('coverage')
    const counts = match.slice(1).map(Number)
    const evidence = modal.locator('.long-evidence')
    await evidence.locator('summary').click()
    const receipts = await evidence.evaluate(el =>
      Array.from(el.querySelectorAll('.long-sources > div'), node => ({
        rows: Number(/(\d+) 条/.exec(node.querySelector('b')?.textContent ?? '')?.[1] ?? 0),
        identity: node.textContent.includes('已回显完整代码')
          ? 'full'
          : node.textContent.includes('只回显证券代码')
            ? 'code'
            : 'request',
        basisEcho: node.textContent.includes('已回显口径'),
      })),
    )
    await evidence.locator('summary').click()
    await radio('最高').click()
    await radio('近 250 日').click()
    await slider.press('End')
    const windowSize = Number(await slider.getAttribute('max'))
    await radio('全部').click()
    const total = Number(await slider.getAttribute('max'))
    const values = await pair.locator('.long-details b').allTextContents()
    const units = /^\d+\.\d{2} 元$/.test(values[0]) && /^≈\d+\.\d{6} 元$/.test(values[1])
    await pair.locator('summary').click()
    const detail = await pair.locator('tbody tr').evaluateAll(
      rows =>
        rows.length === 4 &&
        rows.every(r => {
          const [a, b] = Array.from(r.querySelectorAll('td'), n => n.textContent)
          return /^\d+\.\d{2}$/.test(a) && Number(b) > 0 && b.length <= 30
        }),
    )
    stage = 'ratios'
    const ratios = await inspectLongRatios(modal, venue, total - 1)
    console.log('Installed adjacent ratios', JSON.stringify(ratios))
    if (compare) {
      stage = 'two-day comparison'
      const windows = await inspectBasis(modal, venue)
      console.log('Installed two-day comparison', JSON.stringify({ venue, windows }))
    }
    stage = 'candles'
    const candles = []
    for (const [label, basis, selected] of [
      ['原价 K 线', '不复权', 0],
      ['复权 K 线', '比例前复权', 1],
    ]) {
      await radio(label).click()
      for (const step of ['日 K', '周 K', '月 K']) {
        await radio(step).click()
        const field = pane.getByRole('slider', { name: '历史 K 线位置' })
        await field.waitFor()
        const result = /按(不复权|比例前复权)日线核对 (\d+) 日 · 已画 (\d+) 格 · 留空 (\d+) 格/.exec(
          await pane.getByRole('status').innerText(),
        )
        if (!result || result[1] !== basis) throw Error('basis')
        const [days, drawn, gaps] = result.slice(2).map(Number)
        if (
          days !== counts[0] + counts[selected + 1] ||
          drawn < 1 ||
          drawn > days ||
          drawn + gaps !== Number(await field.getAttribute('max')) ||
          (step === '日 K' && drawn !== days)
        )
          throw Error('coverage')
        candles.push([days, drawn, gaps])
      }
    }
    stage = 'clear'
    await button('清空').click()
    const cleared =
      !(await input.inputValue()) && !(await modal.locator('.long-evidence,.long-pair,.ohlc').count())
    console.log(
      'Installed long history',
      JSON.stringify({ venue, receipts, counts, total, windowSize, units, detail, candles, cleared }),
    )
    if (
      receipts.length !== 2 ||
      receipts.some((r, i) => r.rows !== 1000 || r.rows < counts[0] + counts[i + 1]) ||
      counts[0] < 900 ||
      total !== counts.reduce((a, b) => a + b, 0) ||
      windowSize !== 250 ||
      !units ||
      !detail ||
      !cleared
    )
      process.exitCode = 1
  } finally {
    await close()
  }
} catch {
  console.error('Installed historical comparison failed at', stage, '. No instrument data recorded.')
  process.exitCode = 1
} finally {
  await rm(tmp, { recursive: true, force: true })
}
