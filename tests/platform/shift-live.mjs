// Manually selected date-only exercise. Do not retain files, rows, network
// addresses, screenshots or unfiltered exceptions, even on a failed check.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from '../e2e/fixture.ts'
import { inspectShift } from './shift-observe.ts'
import { inspectSessionFactors } from './factors-observe.ts'

const target = process.argv[2]
const factors = process.argv[3] === 'factors'
if (
  process.argv.length !== (factors ? 4 : 3) ||
  !['noble', 'jammy'].includes(target) ||
  process.env.GUANCHAO_APP !== '/opt/guanchao-stock-p1/guanchao-stock-p1' ||
  process.env.GUANCHAO_TEST_CONTAINER === '1' ||
  process.env.GUANCHAO_SHOTS
)
  throw Error('Requires an installed desktop without screenshots and a known system')
const [day, before] = target === 'noble' ? ['2026-12-31', '2026-12-30'] : ['2026-12-30', '2026-12-29']
const profile = await mkdtemp(join(tmpdir(), 'stock-shift-'))
let stage = 'launch'
try {
  const { page, close } = await launch(profile)
  try {
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    await page
      .getByRole('dialog', { name: '沪深真实行情' })
      .getByRole('button', { name: '沪深收盘表', exact: true })
      .press('Enter')
    const sheet = page.getByRole('dialog', { name: '沪深收盘表', exact: true })
    const button = name => sheet.getByRole('button', { name, exact: true })
    stage = 'current'
    await sheet.getByLabel('收盘日期').fill(day)
    await button('查询收盘表').press('Enter')
    await sheet.locator('.table-stamp,[role=alert]').first().waitFor({ timeout: 30000 })
    if (await sheet.getByRole('alert').count()) throw Error()
    stage = 'previous'
    await button('另查前日 ' + before).press('Enter')
    await sheet.locator('.shift-grid,[role=alert]').first().waitFor({ timeout: 30000 })
    if (await sheet.getByRole('alert').count()) throw Error()
    stage = 'verify'
    const base = await inspectShift(sheet, before, day)
    let checked
    if (factors) {
      stage = 'day factors'
      await button('查当日因子 ' + day).press('Enter')
      const prior = button('另查前日因子 ' + before)
      await prior.or(sheet.getByRole('alert')).first().waitFor({ timeout: 30000 })
      if (await sheet.getByRole('alert').count()) throw Error()
      stage = 'previous factors'
      await prior.press('Enter')
      await sheet.locator('.factor-panes,[role=alert]').first().waitFor({ timeout: 30000 })
      if (await sheet.getByRole('alert').count()) throw Error()
      stage = 'compare factors'
      checked = await inspectSessionFactors(sheet, before, day, base)
    }
    const report = checked ?? base
    stage = 'clear'
    await button('清除前日对照').press('Enter')
    const retained =
      (await sheet.locator('.table-stamp').count()) === 1 &&
      !(await sheet.locator('.shift-grid,.shift-compare,.factor-grid,.factor-line').count())
    await button('清除收盘表').press('Enter')
    const cleared = !(await sheet
      .locator(
        '.table-stamp,.shift-control,.shift-grid,.table-selected,.table-row,.factor-grid,.factor-line',
      )
      .count())
    if (!retained || !cleared) throw Error()
    console.log(
      factors ? 'Installed session factors' : 'Installed session shift',
      target,
      JSON.stringify({ day, before, ...report, retained, cleared }),
    )
  } finally {
    await close()
  }
} catch {
  console.error('Adjacent table check stopped during', stage)
  process.exitCode = 1
} finally {
  await rm(profile, { recursive: true, force: true })
}
