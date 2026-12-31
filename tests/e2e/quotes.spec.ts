import { expect, test } from '@playwright/test'
import { at, demo, launch, moment, resize, screen } from './fixture'

import { intercept, requests } from './quote-fixture'

test('real quotes are explicit, isolated, keyboard readable, and only favorites survive restart', async ({}, info) => {
  const profile = info.outputPath('quotes')
  const { app, page, close } = await launch(profile)
  try {
    await intercept(app)
    const entry = page.getByRole('button', { name: /查看真实行情/ })
    await expect(entry).toBeVisible()
    await screen(page, 'quotes-home')
    await entry.click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const field = panel.getByLabel('沪深股票代码')
    await expect(field).toBeFocused()
    await screen(page, 'quotes-start')
    await panel.getByRole('button', { name: /浦发银行/ }).click()
    expect(await requests(app)).toEqual([])
    await field.fill('000001.SH')
    await field.press('Enter')
    await expect(panel.getByRole('alert')).toContainText('暂不支持指数')
    expect(await requests(app)).toEqual([])
    await field.fill('600666')
    await panel.getByRole('button', { name: '收藏代码' }).click()
    expect(await requests(app)).toEqual([])
    await field.press('Enter')
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    await expect(panel).toContainText('非今日行情')
    await expect(panel).toContainText('31,605,000')
    await expect(panel).toContainText('12,000')
    expect(await requests(app)).toEqual(['https://api.ashareapi.com/v1/quote?code=sh600666'])
    const chart = panel.getByRole('slider')
    await chart.focus()
    await page.keyboard.press('ArrowLeft')
    await expect(chart).toHaveAttribute('aria-valuenow', '29')
    await page.keyboard.press('End')
    await expect(chart).toHaveAttribute('aria-valuenow', '30')
    await field.focus()
    await screen(page, 'quotes-synthetic')
    await panel.getByRole('radio', { name: '明细' }).click()
    await expect(panel.locator('tbody tr')).toHaveCount(30)
    await expect(panel.locator('tbody tr').first()).toContainText('2026-03-27')
    await screen(page, 'quotes-rows')
    await panel.getByRole('button', { name: '刷新行情' }).click()
    await expect(panel.getByRole('alert')).toContainText('保留上次查询结果')
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    await field.fill('000001')
    await expect(panel.getByTestId('online-price')).toHaveCount(0)
    await field.press('Enter')
    await expect(panel.getByRole('alert')).toContainText('没有返回可用数据')
    await expect(panel.locator('.online-result')).toHaveCount(0)
    await field.fill('600000')
    await field.press('Enter')
    await expect(panel).toContainText('缓存已存 360 秒')
    await expect(panel).toContainText('行情源已降级')
    await resize(app, page, 426, 580)
    await screen(page, 'quotes-compact')
    expect(
      await panel.locator('.sheet-body').evaluate(s => s.scrollWidth - s.clientWidth),
    ).toBeLessThanOrEqual(1)
    await page.keyboard.press('Escape')
    await expect(panel).not.toBeVisible()
    expect(await page.evaluate(() => window.guanchao.preferences('personal'))).toMatchObject({
      groups: [{ symbols: [] }],
    })
    await entry.click()
    await expect(panel.locator('.online-result')).toHaveCount(0)
    expect(await requests(app)).toHaveLength(4)
  } finally {
    await close()
  }

  const reopened = await launch(profile)
  try {
    await intercept(reopened.app)
    await reopened.page.getByRole('button', { name: /查看真实行情/ }).click()
    await reopened.page.getByRole('button', { name: '600666.SH', exact: true }).click()
    await expect(reopened.page.getByLabel('沪深股票代码')).toHaveValue('600666.SH')
    await expect(reopened.page.getByTestId('online-price')).toHaveCount(0)
    expect(await requests(reopened.app)).toEqual([])
    await reopened.page.getByRole('button', { name: '移除收藏' }).click()
    await expect(reopened.page.locator('.online-picks')).toHaveCount(0)
  } finally {
    await reopened.close()
  }
})

test('search prefills offline, demo and replay remain isolated, user can cancel, 429 waits', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('quotes-search'))
  try {
    await intercept(app)
    await demo(page)
    await page.keyboard.press('Control+k')
    const search = page.getByRole('combobox')
    await search.fill('600001')
    await page.getByText('查看真实行情 · 600001.SH', { exact: true }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const field = panel.getByLabel('沪深股票代码')
    await expect(field).toHaveValue('600001.SH')
    expect(await requests(app)).toEqual([])
    await field.press('Enter')
    await panel.getByRole('button', { name: '取消查询' }).click()
    await expect(panel.getByRole('alert')).toContainText('已取消')
    await field.fill('600002')
    await field.press('Enter')
    await expect(panel.getByRole('alert')).toContainText('查询过于频繁')
    await expect(panel.getByRole('button', { name: /秒后重试/ })).toBeDisabled()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await at(page, 'DEMO01', '14:32:08')
    await expect(page.getByRole('button', { name: '查看真实行情', exact: true })).toBeVisible()
    await moment(page, '10:33:01')
    await expect(page.getByRole('button', { name: '查看真实行情', exact: true })).toHaveCount(0)
    await page.keyboard.press('Control+k')
    await page.getByRole('combobox').fill('600000')
    await expect(page.getByText(/查看真实行情/)).toHaveCount(0)
    expect(await requests(app)).toHaveLength(2)
  } finally {
    await close()
  }
})

test('dark large text, a narrow chart and the main window boundary', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('quotes-dark'))
  try {
    await intercept(app)
    await demo(page)
    await page.keyboard.press('Control+,')
    await page.getByRole('radio', { name: '深色' }).click()
    await page.getByRole('radio', { name: '130%' }).click()
    await page.keyboard.press('Escape')
    await resize(app, page, 426, 620)
    const trigger = page.getByRole('button', { name: '查看真实行情', exact: true })
    await expect(trigger).toBeInViewport()
    await trigger.click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    await panel.getByRole('button', { name: /宁德时代/ }).click()
    await panel.getByRole('button', { name: '查询行情' }).click()
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    await panel.getByRole('slider').focus()
    await page.keyboard.press('Home')
    await expect(panel.getByRole('slider')).toHaveAttribute('aria-valuenow', '1')
    expect(
      await panel.locator('.sheet-body').evaluate(s => s.scrollWidth - s.clientWidth),
    ).toBeLessThanOrEqual(1)
    await expect(panel.getByRole('heading', { name: '沪深真实行情 · 300750.SZ' })).toBeInViewport()
    await screen(page, 'quotes-dark')
    await page.keyboard.press('Escape')
    await resize(app, page, 1440, 900)
    await page.keyboard.press('Control+,')
    await page.getByText('多屏与副窗', { exact: true }).click()
    const secondary = app.waitForEvent('window')
    await page
      .getByRole('button', { name: /新开副窗/ })
      .first()
      .click()
    const child = await secondary
    await child.waitForLoadState('domcontentloaded')
    await expect(child.getByRole('button', { name: /查看真实行情/ })).toHaveCount(0)
    expect(
      await child.evaluate(async () => {
        try {
          await window.guanchao.onlineQuote('600000.SH')
          return false
        } catch (err) {
          return String(err).includes('主窗口')
        }
      }),
    ).toBe(true)
    expect(await requests(app)).toEqual(['https://api.ashareapi.com/v1/quote?code=sz300750'])
  } finally {
    await close()
  }
})

test('a provider failure keeps the symbol and succeeds only on an explicit second query', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('quotes-retry'))
  try {
    await intercept(app, { failFirst: true })
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const field = panel.getByLabel('沪深股票代码')
    await field.fill('300750')
    await field.press('Enter')
    await expect(panel.getByRole('alert')).toContainText('已连上行情源，但这次取数失败')
    await expect(panel.getByRole('alert')).not.toContainText('not logged')
    await expect(panel.locator('.online-result')).toHaveCount(0)
    await expect(field).toHaveValue('300750.SZ')
    const url = 'https://api.ashareapi.com/v1/quote?code=sz300750'
    expect(await requests(app)).toEqual([url])
    await panel.getByRole('button', { name: '重新查询' }).click()
    await expect(panel.getByRole('region', { name: '300750.SZ 查询结果' })).toBeVisible()
    await expect(panel.getByRole('alert')).toHaveCount(0)
    expect(await requests(app)).toEqual([url, url])
  } finally {
    await close()
  }
})
