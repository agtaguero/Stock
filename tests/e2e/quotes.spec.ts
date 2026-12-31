import { expect, test, type ElectronApplication } from '@playwright/test'
import { at, demo, launch, moment, resize, screen } from './fixture'

// Only the Playwright process installs the transport fixture. No endpoint
// override, demo quote, key or testing switch is shipped with the app.
async function intercept(app: ElectronApplication) {
  await app.evaluate(({ session }) => {
    const isolated = session.fromPartition('guanchao-quotes', { cache: false })
    const calls: string[] = []
    Object.assign(globalThis, { quoteCalls: calls })
    isolated.fetch = async (request, init) => {
      const url = String(request)
      calls.push(url)
      if (url.endsWith('sz000001')) return new Response('not logged', { status: 503 })
      if (url.endsWith('sh600001'))
        return new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener('abort', () => reject(Error('cancelled')))
        })
      if (url.endsWith('sh600002'))
        return new Response(null, { status: 429, headers: { 'Retry-After': '65' } })
      if (calls.filter(s => s === url).length === 2) throw new Error('not logged')
      const data = []
      for (let i = 0; data.length < 30; i++) {
        const d = new Date(Date.parse('2026-03-27T05:00:00Z') - i * 86400000)
        if ([0, 6].includes(d.getUTCDay())) continue
        const value = 25 + Math.cos(i * 0.65) * 1.25 - i * 0.08 + Math.sin(i * 1.8) * 0.45
        const open = value + Math.sin(i * 2.5) * 0.6 - 0.1
        data.push({
          date: d.toISOString().slice(0, 10),
          open: open.toFixed(2),
          high: (Math.max(open, value) + 0.32).toFixed(2),
          low: (Math.min(open, value) - 0.17).toFixed(2),
          last: value.toFixed(2),
          volume: String(12000 + Math.round(1e4 * Math.sin(i))),
          amount: '31605000',
          turnover: '1.24',
        })
      }
      return new Response(
        JSON.stringify({
          ok: true,
          endpoint: 'quote',
          data,
          ...(url.endsWith('sh600000') ? { stale: true, stale_age_s: 360, degraded: true } : {}),
        }),
      )
    }
  })
}
const requests = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as typeof globalThis & { quoteCalls: string[] }).quoteCalls)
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
