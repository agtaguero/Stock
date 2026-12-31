import { expect, test } from '@playwright/test'
import { launch, resize, screen } from './fixture'

test('a later revision cannot rewrite an earlier local cutoff', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('disposable-daily'))
  try {
    const receipts = await page.evaluate(async () => {
      const client = window.guanchao
      const header =
        'exchange,code,trade_date,open,high,low,close,pre_close,volume_shares,amount_yuan,adjustment\n'
      const row = (day: string, close: number) =>
        'SZ,000001,' + day + ',11,13,10,' + close + ',11,360,4200,raw\n'
      const ids = []
      for (const csv of [
        row('20251226', 11) + row('20251230', 12),
        row('20251229', 11) + row('20251230', 13),
      ]) {
        const draft = await client.dailyPreview(new TextEncoder().encode(header + csv))
        if (!draft.ticket) throw new Error('missing preview')
        const edition = await client.dailyCommit({
          ticket: draft.ticket,
          fileSha: draft.summary.fileSha,
        })
        ids.push(edition.id)
      }
      return ids
    })
    expect(receipts).toEqual([1, 2])
    await page.getByRole('button', { name: '导入本机日线' }).click()
    const area = page.locator('.asof')
    await area.locator('summary').first().click()
    const check = area.getByRole('button', { name: '核对快照' })
    await check.click()
    const report = page.getByRole('region', { name: '时点核对结果' })
    await expect(report).toContainText('已见 3 日')
    await expect(report).toContainText('13.00')
    await area.getByLabel('可见时点').selectOption('1')
    await expect(report).toHaveCount(0)
    await check.click()
    await expect(report).toContainText('截至版本 #1')
    await expect(report).toContainText('已见 2 日')
    await expect(report).toContainText('缺口 1 日')
    await expect(report).toContainText('12.00')
    await expect(report).not.toContainText('13.00')
    await report.getByText('查看缺口日期').click()
    await expect(report).toContainText('2025-12-29')
    await check.scrollIntoViewIfNeeded()
    await screen(page, 'p19-local-history')
    await resize(app, page, 426, 750)
    await expect
      .poll(() => page.locator('.sheet-body').evaluate(e => e.scrollWidth - e.clientWidth))
      .toBe(0)
    await area.getByLabel('可见时点').selectOption('time')
    await area.getByLabel('上海时间', { exact: true }).fill('2026-01-01T18:15')
    await check.click()
    await expect(report).toContainText('当时还没有可见版本')
    await expect(report).toContainText('缺口 3 日')
    await expect(page.locator('.daily-title')).toContainText('13.00')
  } finally {
    await close()
  }
})
