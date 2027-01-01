// Only the manually selected SH/SZ exercise may access these public examples.
// Do not take screenshots, preserve files, or pass exception text to CI.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from '../e2e/fixture.ts'
import { inspectSnapshot } from './snapshot-observe.ts'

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
const profile = await mkdtemp(join(tmpdir(), 'stock-snapshot-'))
let stage = 'launch'
try {
  const { page, close } = await launch(profile)
  try {
    const home = market === 'SH'
    const panel = page.getByRole('region', { name: home ? '首页单查' : '收藏行情', exact: true })
    if (home) {
      await panel.getByRole('textbox', { name: '首页沪深股票代码' }).fill(symbol)
    } else {
      await page.getByRole('button', { name: /查看真实行情/ }).click()
      const sheet = page.getByRole('dialog', { name: '沪深真实行情' })
      await sheet.getByLabel('沪深股票代码').fill(symbol)
      await sheet.getByRole('button', { name: '收藏代码', exact: true }).click()
      await sheet.getByRole('button', { name: '移除收藏', exact: true }).waitFor()
      await page.keyboard.press('Escape')
      await panel.locator('.pin-snapshot > summary').press('Enter')
    }
    const daily = panel.locator(home ? '.fq-result header' : '.wd-date time')
    const snapshot = panel.getByRole('region', { name: '首页单只快照' })
    const hint = await snapshot.locator('.hs-hint').textContent()
    if (!hint?.includes('api.winmale.com') || !hint.includes(symbol.slice(0, 6))) throw Error()
    stage = 'snapshot'
    await snapshot.getByRole('button', { name: '查询个股快照' }).press('Enter')
    await panel.locator('.stock-snapshot,[role=alert]').first().waitFor({ timeout: 20000 })
    const separate = !(await daily.count()) && !(await panel.locator('.stock-check').count())
    if (!separate || (await panel.getByRole('alert').count())) throw Error()
    stage = 'quote'
    if (home) await panel.getByRole('textbox', { name: '首页沪深股票代码' }).press('Enter')
    else await panel.getByRole('button', { name: '查询本页 1 只', exact: true }).press('Enter')
    await daily.or(panel.getByRole('alert')).first().waitFor({ timeout: 20000 })
    if (await panel.getByRole('alert').count()) throw Error()
    stage = 'compare'
    const observed = await inspectSnapshot(panel, symbol)
    stage = 'clear'
    await snapshot.getByRole('button', { name: '清除快照' }).press('Enter')
    const cleared = !(await panel.locator('.stock-snapshot').count())
    const retained = (await daily.count()) === 1
    if (!cleared || !retained) throw Error()
    await panel.getByRole('button', { name: home ? '清空单查' : '清空报价', exact: true }).press('Enter')
    const reset = !(await daily.count()) && !(await panel.locator('.stock-snapshot').count())
    if (!reset) throw Error()
    console.log(
      'Installed stock snapshot',
      market,
      JSON.stringify({
        ...observed,
        cleared,
        retained,
        entry: home ? 'single' : 'pinned',
        separate,
        reset,
      }),
    )
  } finally {
    await close()
  }
} catch {
  console.error('Snapshot check stopped during', stage)
  process.exitCode = 1
} finally {
  await rm(profile, { recursive: true, force: true })
}
