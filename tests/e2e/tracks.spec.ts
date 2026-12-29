import { expect, test } from '@playwright/test'
import { at, demo, launch, moment, resize, screen } from './fixture'

test('study intervals end at the evidence, with individually navigable timestamps', async ({}, info) => {
  const { page, app, close } = await launch(info.outputPath('tracks'))
  try {
    await demo(page)
    const b = page.locator('[data-track="B"]')
    await expect(b).toContainText('尚未提交')
    await expect(b.locator('.finish')).toHaveCount(0)
    await expect(page.locator('[data-track="D"]')).toContainText('未参与')
    await screen(page, 'p14-tracks-live')
    await moment(page, '收盘后 17:20')
    await at(page, 'DEMO01', '17:20:00')
    await expect(b.locator('.finish')).toContainText('15:20 验证未过线')
    await expect(b.locator('.track-main')).not.toContainText('未过线')
    await expect(b.locator('.track-main')).toContainText('10:34 验证放量延续')
    const director = page.locator('[data-track="总监"]')
    await expect(director.locator('.finish')).toContainText('16:20 暂不买入')
    for (const lane of [b, director]) {
      const end = lane.locator('.finish')
      const time = await end.getAttribute('data-time')
      const pin = page.locator('.event-pin[title^="' + time + '"]')
      const nodeX = await end.evaluate(el => parseFloat((el as HTMLElement).style.left))
      expect(nodeX).toBeCloseTo(await pin.evaluate(el => parseFloat((el as HTMLElement).style.left)), 1)
      const bar = await lane.locator('.track-bar').boundingBox()
      const marker = await end.boundingBox()
      expect(Math.abs(bar!.x + bar!.width - marker!.x - marker!.width / 2)).toBeLessThan(1)
      expect(marker!.width).toBeGreaterThanOrEqual(24)
      expect(marker!.height).toBeGreaterThanOrEqual(24)
    }
    await page.keyboard.press('w')
    await screen(page, 'p14-tracks-after')
    for (const [target, time, note] of [
      [director.locator('.start'), '10:33:05', '两队尚未开始'],
      [b.locator('.start'), '10:34:08', 'B 队验证放量延续'],
      [b.locator('.finish'), '15:20:00', '扣费后 4.2%'],
      [director.locator('.finish'), '16:20:00', '未经验证的策略'],
    ] as const) {
      await target.click()
      const modal = page.getByRole('dialog')
      await expect(modal).toContainText('可见时间 · 2026-12-29 ' + time)
      await expect(modal).toContainText(note)
      await page.keyboard.press('Escape')
      await expect(target).toBeFocused()
    }
    await b.locator('.finish').click()
    await page.locator('#event-replay').click()
    await at(page, 'DEMO01', '15:20:00')
    await expect(director.locator('.finish')).toHaveCount(0)
    await screen(page, 'p14-track-replay')
    await page.keyboard.press('Alt+ArrowLeft')
    await at(page, 'DEMO01', '15:19:59')
    await expect(page.locator('.tracks')).not.toContainText(/未过线|暂不买入/)
    await expect(page.locator('.track-node.finish')).toHaveCount(0)
    await page.keyboard.press('Alt+ArrowRight')
    await at(page, 'DEMO01', '15:20:00')
    await page.getByRole('button', { name: '放大图表' }).click()
    await expect(b.locator('.start')).toHaveCount(0)
    await expect(b.locator('.track-bar')).toBeVisible()
    await expect(b.locator('.finish')).toBeVisible()
    await screen(page, 'p14-tracks-zoom')
    await resize(app, page, 426, 720)
    await page.locator('.compact-tracks').click()
    await expect(page.getByRole('dialog')).toContainText('B 队策略未过线')
    await expect(page.getByRole('dialog')).not.toContainText('暂不买入')
  } finally {
    await close()
  }
})

test('one minute between a simulated order and its partial fill keeps both records reachable', async ({}, info) => {
  const { page, close } = await launch(info.outputPath('fill'))
  try {
    await demo(page)
    await page.locator('#watch-DEMO03').click()
    await at(page, 'DEMO03', '14:32:08')
    const account = page.locator('[data-track="主账户"]')
    await expect(account.locator('.finish')).toContainText('14:09 成交 700 股')
    await account.locator('.finish').click()
    await expect(page.getByRole('dialog')).toContainText('另有 700 股未成交')
    await page.keyboard.press('Escape')
    await account.locator('.track-main').click({ position: { x: 32, y: 12 } })
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /模拟买入委托 1,400 股/ })
      .click()
    await expect(page.locator('dialog[open]').last()).toContainText('限价 31.20 元')
    await page.locator('#event-replay').click()
    await at(page, 'DEMO03', '14:08:00')
    await expect(account).toContainText('委托 1,400 股')
    await expect(account).not.toContainText('700 股')
    await page.keyboard.press('Shift+ArrowRight')
    await at(page, 'DEMO03', '14:09:00')
    await expect(account.locator('.finish')).toBeVisible()
  } finally {
    await close()
  }
})

test('reopening the same strategy shows its result even from a different trial tab', async ({}, info) => {
  const { page, close } = await launch(info.outputPath('reopen'))
  try {
    await demo(page)
    await moment(page, '收盘后 17:20')
    await at(page, 'DEMO01', '17:20:00')
    await page.locator('[data-track="B"] .finish').click()
    await page.locator('#event-cost').click()
    const detail = page.locator('#experiment-cost')
    await expect(detail).toBeFocused()
    await page.getByRole('radio', { name: '样本', exact: true }).click()
    await expect(page.locator('.sample-list')).toBeVisible()
    await page.keyboard.press('Control+k')
    await page.getByRole('combobox').fill('放量延续 v3.2')
    await page.keyboard.press('Enter')
    await expect(detail).toBeVisible()
    await expect(detail).toBeFocused()
    await page.getByRole('button', { name: '后退', exact: true }).click()
    await expect(page.locator('#search-row-0')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.locator('.sample-list')).toBeVisible()
  } finally {
    await close()
  }
})
