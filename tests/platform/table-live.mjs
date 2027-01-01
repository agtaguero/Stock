// Only the manually selected SH/SZ exercise may access these public examples.
// Do not take screenshots, preserve files, or pass exception text to CI.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from '../e2e/fixture.ts'
import { inspectTable } from './table-observe.ts'

const market = process.argv[2]
if (
  process.argv.length !== 3 ||
  !['SH', 'SZ'].includes(market) ||
  process.env.GUANCHAO_APP !== '/opt/guanchao-stock-p1/guanchao-stock-p1' ||
  process.env.GUANCHAO_TEST_CONTAINER === '1' ||
  process.env.GUANCHAO_SHOTS
)
  throw Error('Requires a sandboxed installation without screenshots and SH or SZ')

const symbol = market === 'SH' ? '600667.SH' : '000001.SZ'
const day = market === 'SH' ? '2026-12-31' : '2026-12-30'
const profile = await mkdtemp(join(tmpdir(), 'stock-table-'))
let stage = 'launch'
try {
  const { page, close } = await launch(profile)
  try {
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const input = panel.getByLabel('沪深股票代码')
    await input.fill(symbol)
    stage = 'primary'
    await panel.getByRole('button', { name: '收藏代码', exact: true }).click()
    await input.press('Enter')
    await panel.locator('.online-result,[role=alert]').first().waitFor({ timeout: 20000 })
    if (await panel.getByRole('alert').count()) throw Error()
    stage = 'table'
    await panel.getByRole('button', { name: '沪深收盘表', exact: true }).press('Enter')
    const sheet = page.getByRole('dialog', { name: '沪深收盘表', exact: true })
    await sheet.getByLabel('收盘日期').fill(day)
    await sheet.getByRole('button', { name: '查询收盘表', exact: true }).press('Enter')
    await sheet.locator('.table-stamp,[role=alert]').first().waitFor({ timeout: 30000 })
    if (await sheet.getByRole('alert').count()) throw Error()
    stage = 'compare'
    const observed = await inspectTable(sheet, symbol, day)
    stage = 'clear'
    await sheet.getByRole('button', { name: '清除收盘表', exact: true }).press('Enter')
    const cleared = !(await sheet.locator('.table-stamp,.table-row,.table-selected').count())
    await page.keyboard.press('Escape')
    const retained = (await panel.getByTestId('online-price').count()) === 1
    if (!cleared || !retained || (await sheet.count())) throw Error()
    console.log(
      'Installed market table',
      market,
      JSON.stringify({ day, ...observed, cleared, retained }),
    )
  } finally {
    await close()
  }
} catch {
  console.error('Market table check stopped during', stage)
  process.exitCode = 1
} finally {
  await rm(profile, { recursive: true, force: true })
}
