// Exercise the eight published synthetic examples from an empty, isolated profile.
import { launch, screen, resize } from '../e2e/fixture.ts'
import { installStatements } from '../performance/statement-work.mjs'
import { expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

assert.ok(process.env.GUANCHAO_APP, 'Choose an installed test application')
const examples = fileURLToPath(new URL('../../docs/evidence/p14/examples/', import.meta.url))
const income = fileURLToPath(
  new URL('../../docs/evidence/p15/examples/06-fictional-income.csv', import.meta.url),
)
const disclosure = fileURLToPath(
  new URL('../../docs/evidence/p16/examples/07-fictional-ten-thousands.csv', import.meta.url),
)
const folder = await mkdtemp('/tmp/gc-example-')
const { app, page, close } = await launch(folder)
const choose = name => page.getByRole('radio', { name, exact: true }).click()
const button = name => page.getByRole('button', { name, exact: true })
const edition = page.getByLabel('日线版本', { exact: true })
const title = page.locator('.daily-title')
const files = (await readdir(examples)).filter(f => f.includes('fictional-')).sort()
const select = async i => {
  await page.getByLabel('选择历史日线文件').setInputFiles(join(examples, files[i - 1]))
  await expect(page.locator('.local-preview')).toBeVisible()
}
const save = async i => {
  await button('确认保存到本机').click()
  await expect(page.getByRole('status').filter({ hasText: '已保存版本 #' + i })).toBeVisible()
  await expect(page.getByText('读取本机日线中', { exact: true })).toHaveCount(0)
  await expect(edition).toHaveValue(String(i))
}
try {
  await resize(app, page, 1440, 900)
  await button('导入本机日线').click()
  assert.equal(files.length, 5)
  await choose('整表核对')
  await page.getByLabel('选择日线文件 A').setInputFiles(join(examples, files[0]))
  await page.getByLabel('选择日线文件 B').setInputFiles(join(examples, files[1]))
  await button('核对两份文件').click()
  const panel = page.getByRole('region', { name: '整表核对结果' })
  for (const label of ['3 条待核', '数值不同 1', '有缺项 1', '仅 A 有记录 1', 'Tushare']) {
    await expect(page.locator('.check-files')).toContainText(label)
  }
  await expect(panel).toContainText('12.01 元')
  await screen(page, 'p15-pair')
  await panel.locator('summary').click()
  await panel.locator('table').scrollIntoViewIfNeeded()
  await expect(panel.locator('tbody tr')).toHaveCount(7)
  await screen(page, 'p15-checks')
  await choose('利润表')
  await page.getByLabel('选择利润表文件').setInputFiles(income)
  const report = page.getByRole('region', { name: '利润表核对结果' })
  await expect(report).toContainText('有效记录 5 条')
  await expect(report).toContainText('相符 2 条　有差额 1 条　未验算 2 条')
  await expect(report).toContainText('待核差额 0.01')
  await screen(page, 'p15-filing')
  const line = report.getByRole('listitem').filter({ hasText: 'CSV 第 2 行' })
  const pair = page.getByRole('region', { name: '对照另一条利润表记录' })
  await line.getByRole('button', { name: '逐项对照' }).click()
  await pair.getByLabel('选择 B 记录').selectOption('4')
  await pair.getByLabel('A 的利润单位').selectOption('元')
  await pair.getByLabel('B 的利润单位').selectOption('元')
  await pair.getByRole('checkbox').check()
  const verifyDelta = async () => {
    await expect(pair).toContainText('可比 5 项　不同 4 项　未算 0 项')
    const table = pair.getByRole('table')
    await expect(table).toContainText('-178,000')
    await expect(table).toContainText('-177,999.99')
    await expect(table).toContainText('-0.1')
  }
  await verifyDelta()
  await pair.getByLabel('选择 B 利润表文件').setInputFiles(disclosure)
  await expect(pair).toContainText('另一文件 · 符合条件 1 条')
  await pair.getByLabel('选择 B 记录').selectOption('2')
  await expect(pair.getByLabel('B 的利润单位')).toHaveValue('万元')
  await expect(pair.getByLabel('B 的利润单位')).toBeDisabled()
  await expect(pair.getByLabel('A 的利润单位')).toHaveValue('')
  await expect(pair.getByRole('checkbox')).not.toBeChecked()
  await pair.getByLabel('A 的利润单位').selectOption('元')
  await pair.getByRole('checkbox').check()
  await verifyDelta()
  await pair.getByText('核对换算前的利润原值').click()
  await expect(pair.locator('.pair-original')).toContainText('105.6 万元')
  await pair.getByRole('table').scrollIntoViewIfNeeded()
  await screen(page, 'p16-pair')

  await report.getByLabel('实际公告日早于').fill('2025-04-29')
  await expect(report.getByRole('listitem')).toHaveCount(2)
  await expect(report).not.toContainText('1,056,000')
  await screen(page, 'p15-cutoff')
  await expect(pair).toHaveCount(0)
  await line.getByRole('button', { name: '逐项对照' }).click()
  await pair.getByLabel('选择 B 利润表文件').setInputFiles(disclosure)
  await expect(pair).toContainText('另一文件 · 符合条件 0 条')
  await expect(pair.getByRole('table')).toHaveCount(0)
  await page.getByLabel('选择利润表文件', { exact: true }).setInputFiles(disclosure)
  await expect(pair).toHaveCount(0)
  await expect(report).toContainText('有效记录 4 条')
  await expect(report).toContainText('待核差额 0.000001万元')
  await expect(report).toContainText('公告摘录 · 万元 · 元/股')
  await screen(page, 'p16-transcription')
  // The same rows drive the IPC memory and concurrent playback tests.
  for (const chinese of [false, true]) {
    const setup = await page.evaluate(installStatements, chinese)
    assert.equal(setup.bytes, chinese ? 350376 : 262220)
    await page.evaluate(() => window.verifyStatementPair())
  }
  assert.deepEqual(await page.evaluate(() => window.guanchao.dailyEditions()), [])
  await choose('日线文件')
  const alertExample = fileURLToPath(
    new URL('../../docs/evidence/p17/examples/08-fictional-reference.csv', import.meta.url),
  )
  await page.getByLabel('选择历史日线文件').setInputFiles(alertExample)
  const check = page.locator('.local-preview')
  await expect(check).toContainText('涨跌额与本行收盘、前收不符')
  await expect(check).toContainText('涨跌幅与重算结果不符')
  await expect(check).toContainText('前收缺失')
  await expect(check).toContainText('+1.68%')
  await screen(page, 'p17-review')
  await button('关闭预览').click()
  await expect(check).toHaveCount(0)
  assert.deepEqual(await page.evaluate(() => window.guanchao.dailyEditions()), [])
  for (const i of [1, 2]) {
    await select(i)
    await save(i)
  }
  await expect(title).toContainText('12.01')
  await edition.selectOption('1')
  await expect(title).toContainText('12.00')
  await page.locator('.source-compare summary').click()
  await button('核对本页').click()
  const totals = page.locator('.compare-totals')
  for (const k of ['完全一致', '数值不同', '无当日记录', '有缺项'])
    await expect(totals).toContainText(k + ' 1 日')
  await page.locator('.source-compare table').scrollIntoViewIfNeeded()
  await screen(page, 'demo-reconcile')
  await select(3)
  await save(3)
  await expect(title).toContainText('12.01')
  await select(4)
  await expect(page.locator('.local-preview')).toContainText('收盘 12.00 → 12.02')
  await screen(page, 'demo-preview')
  await save(4)
  await expect(title).toContainText('12.02')
  await expect(page.locator('.day-revised')).toContainText('收盘 12.00 → 12.02')
  await select(1)
  await expect(page.locator('.local-preview')).toContainText('版本 #1 已收录')
  await button('关闭预览').click()
  await select(5)
  await save(5)
  await page.getByLabel('本版本代码或简称').fill('600000')
  await page.getByLabel('本版本代码或简称').press('Enter')
  await expect(title).toContainText('14.57')
  await expect(title).toContainText('2025-09-26')
  await button('展开图表').click()
  await expect(page.locator('.day-legend')).toContainText('80 根')
  await screen(page, 'demo-chart')
  const rows = await page.evaluate(async () => {
    const settings = await window.guanchao.status()
    const reports = await window.guanchao.dailyEditions()
    return { versions: reports.length, busy: settings.busy, ai: settings.ai, trading: settings.trading }
  })
  assert.deepEqual(rows, { versions: 5, busy: false, ai: false, trading: false })
  console.log(JSON.stringify(rows))
} finally {
  await close()
  await rm(folder, { force: true, recursive: true })
}
