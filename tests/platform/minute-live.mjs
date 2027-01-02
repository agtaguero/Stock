// Only the manually selected SH/SZ exercise may access these public examples.
// Do not take screenshots, preserve files, or pass exception text to CI.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspectMinuteWindows } from './minute-window-observe.ts'
import { launch } from '../e2e/fixture.ts'
import { inspectMinutes, inspectOffsets, selectArchivedDay } from './minute-observe.ts'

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
const profile = await mkdtemp(join(tmpdir(), 'stock-minute-'))
let stage = 'launch'
try {
  const { page, close } = await launch(profile)
  try {
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const input = panel.getByLabel('沪深股票代码')
    await input.fill(symbol)
    stage = 'quote'
    await input.press('Enter')
    await panel.locator('.online-result,[role=alert]').first().waitFor({ timeout: 20000 })
    if (await panel.getByRole('alert').count()) throw Error()
    await panel.getByRole('radio', { name: '盘后分时' }).click()
    const section = panel.getByRole('region', { name: '盘后分时', exact: true })
    stage = 'select'
    const fixed = await selectArchivedDay(section, '2026-12-30')
    stage = 'minute'
    await section.getByRole('button', { name: '查询盘后分时' }).press('Enter')
    await section.locator('.minute-result,[role=alert]').first().waitFor({ timeout: 20000 })
    if (await section.getByRole('alert').count()) throw Error()
    stage = 'compare'
    const observed = await inspectMinutes(section)
    stage = 'offsets'
    const offsets = await inspectOffsets(section)
    stage = 'intervals'
    const windows = await inspectMinuteWindows(section)
    stage = 'clear'
    await section.getByRole('button', { name: '清除分时' }).press('Enter')
    const cleared = !(await section.locator('.minute-result,svg,table').count())
    const retained = (await panel.getByTestId('online-price').count()) === 1
    if (!cleared || !retained) throw Error()
    await page.keyboard.press('Escape')
    console.log(
      'Installed minute archive',
      market,
      JSON.stringify({ fixed, ...observed, offsets, windows, cleared, retained }),
    )
  } finally {
    await close()
  }
} catch {
  console.error('Minute check stopped during', stage)
  process.exitCode = 1
} finally {
  await rm(profile, { recursive: true, force: true })
}
