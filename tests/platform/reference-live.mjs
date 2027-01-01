// Only the manually selected SH/SZ exercise may access these public examples.
// Do not take screenshots, preserve files, or pass exception text to CI.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from '../e2e/fixture.ts'
import { inspectReferences, inspectPrecision } from './reference-observe.ts'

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
const profile = await mkdtemp(join(tmpdir(), 'stock-reference-'))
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
    await panel.getByRole('radio', { name: '昨收核对' }).click()
    const section = panel.getByRole('region', { name: '昨收参考价核对' })
    stage = 'origin'
    await section.getByRole('button', { name: '查询昨收参考价' }).click()
    await section.locator('.reference-overview,[role=alert]').first().waitFor({ timeout: 20000 })
    if (await section.getByRole('alert').count()) throw Error()
    stage = 'factor'
    await section.getByRole('button', { name: '查询累计因子' }).click()
    await section
      .locator('.reference-overview p:nth-of-type(2),[role=alert]')
      .first()
      .waitFor({ timeout: 20000 })
    if (await section.getByRole('alert').count()) throw Error()
    stage = 'compare'
    const observed = await inspectReferences(section)
    stage = 'activity'
    const precision = await inspectPrecision(
      section,
      observed.aligned + observed.mismatch,
      observed.aligned,
    )
    stage = 'clear'
    await section.getByRole('button', { name: '清除核对' }).click()
    const cleared = !(await section
      .locator('.reference-overview,.reference-reading,.reference-context,.precision')
      .count())
    const retained = (await panel.getByTestId('online-price').count()) === 1
    if (!cleared || !retained) throw Error()
    await page.keyboard.press('Escape')
    console.log(
      'Installed daily reference',
      market,
      JSON.stringify({ ...observed, cleared, retained, precision }),
    )
  } finally {
    await close()
  }
} catch {
  console.error('Reference check stopped during', stage)
  process.exitCode = 1
} finally {
  await rm(profile, { recursive: true, force: true })
}
