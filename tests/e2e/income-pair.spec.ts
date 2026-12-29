import { expect, test, type Page } from '@playwright/test'
import { launch, resize, screen } from './fixture'

const headers =
  'ts_code,ann_date,f_ann_date,end_date,report_type,comp_type,basic_eps,diluted_eps,n_income,n_income_attr_p,minority_gain,update_flag'
const initial = '300001.SZ,20250426,20250426,20241231,1,1,0.91,,1500000,1234000,266000,0'
const later = '300001.SZ,20250428,20250429,20241231,1,1,0.81,0.8,1322000.01,1056000,266000,1'
const tenThousands = '300001.SZ,20250428,20250429,20241231,1,1,0.81,0.8,132.200001,105.6,26.6,1'
const missing = initial.replace('20250426,20250426', '20250426,')
const json = (...rows: string[]) =>
  JSON.stringify({
    code: 0,
    msg: null,
    data: { fields: headers.split(','), items: rows.map(row => row.split(',').map(s => s || null)) },
  })
const file = (page: Page, body: string, b = false) =>
  page.getByLabel(b ? '选择 B 利润表文件' : '选择利润表文件', { exact: true }).setInputFiles({
    name: 'PRIVATE.' + (body.startsWith('{') ? 'json' : 'csv'),
    mimeType: body.startsWith('{') ? 'application/json' : 'text/csv',
    buffer: Buffer.from(body),
  })
const csv = (...rows: string[]) => [headers, ...rows].join('\n') + '\n'

async function enter(page: Page) {
  await expect(page.getByRole('button', { name: '导入本机日线' })).toBeVisible()
  await page.keyboard.press('Control+k')
  await page.getByRole('combobox').fill('归母净利润')
  await page.getByText('本机利润表核对', { exact: true }).click()
  await expect(page.getByRole('radio', { name: '利润表' })).toBeChecked()
}

test('two same-scope records require an explicit choice and units, with no dates leaking through a filter', async ({}, info) => {
  const { page, close } = await launch(info.outputPath('two-lines'))
  const pair = page.getByRole('region', { name: '对照另一条利润表记录' })
  const table = pair.getByRole('table')
  const item = page.locator('.income-rows li').filter({ hasText: 'CSV 第 2 行' })
  const visit = () => item.getByRole('button', { name: '逐项对照' }).click()
  try {
    await enter(page)
    await file(page, csv(initial, later, later, initial.replace(',1,1,0.91', ',6,1,0.91'), missing))
    await visit()
    await expect(pair).toContainText('同一文件 · 符合条件 2 条')
    await expect(table).toHaveCount(0)
    await pair.getByLabel('选择 B 记录').selectOption('3')
    await expect(table).toContainText('待确认单位')
    await expect(pair).toContainText('可比 0 项')
    await pair.getByLabel('A 的利润单位').selectOption('元')
    await expect(table).not.toContainText('-178,000')
    await pair.getByLabel('B 的利润单位').selectOption('元')
    await expect(pair).toContainText('可比 3 项')
    await expect(table).toContainText('-178,000')
    await expect(table).toContainText('-177,999.99')
    await pair.getByRole('checkbox').check()
    await expect(pair).toContainText('可比 4 项　不同 3 项　未算 1 项')
    await expect(table).toContainText('-0.1')
    await expect(table).toContainText('A 缺项')
    await expect(pair).not.toContainText('PRIVATE')
    await pair.getByRole('button', { name: '改看 A − B' }).click()
    await expect(table).toContainText('+178,000')
    await expect(table).toContainText('A 缺项')
    await expect(table).not.toContainText('B 缺项')
    await pair.getByLabel('选择 B 记录').selectOption('6')
    await expect(pair.getByLabel('A 的利润单位')).toHaveValue('')
    await expect(pair.getByRole('checkbox')).not.toBeChecked()
    await expect(pair).toContainText('实际公告日　缺失')
    const cut = page.getByLabel('实际公告日早于')
    await cut.fill('2025-04-29')
    await expect(pair).toHaveCount(0)
    await visit()
    await expect(pair).toContainText('符合条件 0 条')
    await file(page, csv(later, missing), true)
    await expect(pair).toContainText('另一文件 · 符合条件 0 条')
    await expect(pair).not.toContainText('1,056,000')
    await expect(table).toHaveCount(0)
    await pair.getByRole('button', { name: '回到同一文件' }).click()
    await expect(pair).toContainText('同一文件 · 符合条件 0 条')
    await cut.fill('')
    await visit()
    await file(page, 'bad')
    await expect(page.locator('.income-check [role=alert]')).toBeVisible()
    await expect(pair).toHaveCount(0)
    expect(await page.evaluate(() => window.guanchao.dailyEditions())).toEqual([])
  } finally {
    await close()
  }
})

test('compare two local income files, reset failed replacements and preserve exact signed decimals at narrow widths', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('two-files'))
  const pair = page.getByRole('region', { name: '对照另一条利润表记录' })
  const table = pair.getByRole('table')
  const candidate = pair.getByLabel('选择 B 记录')
  const fit = async () =>
    expect
      .poll(() =>
        page
          .locator(
            '.income-check,.income-rows,.income-pair,.pair-grid,.pair-item,.pair-units,.pair-choice,.pair-documents',
          )
          .evaluateAll(nodes => nodes.filter(n => n.scrollWidth > n.clientWidth + 1).length),
      )
      .toBe(0)
  try {
    await enter(page)
    await file(page, csv(initial))
    await page.getByRole('button', { name: '逐项对照' }).click()
    await expect(pair).toContainText('符合条件 0 条')
    await file(
      page,
      json(
        tenThousands,
        tenThousands.replace(',1,1,0.81', ',1,2,0.81'),
        tenThousands.replace(',1,1,0.81', ',2,1,0.81'),
        tenThousands.replace('300001', '300002'),
        tenThousands.replace('20241231', '20240930'),
        tenThousands.replace('105.6', '-99999999999999999999.999999999999'),
      ),
      true,
    )
    await expect(pair).toContainText('另一文件 · 符合条件 2 条')
    await candidate.selectOption({ index: 1 })
    await expect(pair).toContainText('JSON 第 1 条')
    await pair.getByLabel('A 的利润单位').selectOption('元')
    await pair.getByLabel('B 的利润单位').selectOption('万元')
    await pair.getByRole('checkbox').check()
    await expect(table).toContainText('-178,000')
    await expect(table).toContainText('-0.1')
    await expect(pair).toContainText('原表待核差额 0.000001')
    await pair.getByText('核对换算前的利润原值').click()
    await expect(pair.locator('.pair-original')).toContainText('105.6 万元')
    await fit()
    await table.scrollIntoViewIfNeeded()
    await screen(page, 'p16-income-units')
    await candidate.selectOption({ index: 2 })
    await expect(table).toContainText('待确认单位')
    await pair.getByLabel('A 的利润单位').selectOption('元')
    await pair.getByLabel('B 的利润单位').selectOption('亿元')
    await expect(table).toContainText('999.9999')
    await fit()
    for (const width of [900, 540, 426]) {
      await resize(app, page, width, 750)
      await fit()
    }
    await table.scrollIntoViewIfNeeded()
    await screen(page, 'p16-income-narrow')
    await file(page, 'bad', true)
    await expect(pair.getByRole('alert')).toBeVisible()
    await expect(table).toHaveCount(0)
    await expect(pair).not.toContainText('PRIVATE')
    await expect(pair).not.toContainText('999.9999')
    await pair.getByRole('button', { name: '回到同一文件' }).click()
    await expect(pair.getByRole('alert')).toHaveCount(0)
    await page.getByRole('button', { name: '收起对照' }).click()
    await expect(pair).toHaveCount(0)
    expect(await page.evaluate(() => window.guanchao.dailyEditions())).toEqual([])
    const status = await page.evaluate(() => window.guanchao.status())
    expect([status.ai, status.trading, status.subscriptions]).toEqual([false, false, 0])
  } finally {
    await close()
  }
})
