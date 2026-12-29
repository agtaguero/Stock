import { expect, test } from '@playwright/test'
import { at, demo, launch, moment, screen } from './fixture'

test('drag the moon to the alert, then step across the receipt boundary in both directions', async ({}, info) => {
  const { page, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    const alert = page.locator('.event-pin').filter({ hasText: '10:32 放量' })
    const marker = await alert.boundingBox()
    expect(marker).not.toBeNull()
    expect(marker!.width).toBeGreaterThanOrEqual(24)
    expect(marker!.height).toBeGreaterThanOrEqual(24)
    const slider = page.getByRole('slider', { name: '月亮时间轴' })
    const grip = await slider.boundingBox()
    expect(grip).not.toBeNull()
    const dragY = grip!.y + grip!.height / 2
    await page.mouse.move(grip!.x + grip!.width / 2, dragY)
    await page.mouse.down()
    await page.mouse.move(marker!.x + 12, dragY, { steps: 18 })
    await expect(slider).toHaveAttribute('aria-valuetext', /10:33:01$/)
    await page.mouse.up()
    await at(page, 'DEMO01', '10:33:01')
    await expect(page.getByTestId('why-panel')).toContainText('提醒刚到')
    await expect(page.getByRole('figure')).toHaveAttribute('aria-label', /澄远动力.*10:33:01/)
    await expect(page.getByTestId('watch-DEMO01')).toHaveAttribute('aria-label', /10:33:01/)
    for (const [key, time, text] of [
      ['Alt+ArrowLeft', '10:33:00', '5,642'],
      ['Alt+ArrowLeft', '10:32:59', '5,598'],
      ['Alt+ArrowRight', '10:33:00', '5,642'],
      ['Alt+ArrowRight', '10:33:01', '提醒刚到'],
      ['Shift+ArrowRight', '10:33:05', '已派给'],
    ]) {
      await page.keyboard.press(key)
      await at(page, 'DEMO01', time)
      await expect(slider).toHaveAttribute('aria-valuetext', new RegExp(time))
      await expect(page.getByTestId('why-panel')).toContainText(text)
      if (time === '10:32:59') {
        await expect(page.locator('.event-pin')).toHaveCount(0)
        await expect(page.getByText('10:32 未收齐', { exact: true })).toBeVisible()
      }
    }
    await page.keyboard.press('Escape')
    await at(page, 'DEMO01', '14:32:08')
    await alert.click()
    const events = page.locator('.event-choice')
    await expect(events).toHaveCount(4)
    await events.nth(0).focus()
    await page.keyboard.press('ArrowDown')
    await expect(events.nth(1)).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.locator('dialog[open]')).toHaveCount(2)
    await page.keyboard.press('Escape')
    await expect(events.nth(1)).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(alert).toBeFocused()
  } finally {
    await close()
  }
})

test('return from B review to the original focus, or keep the current workspace and resume', async ({}, info) => {
  const { page, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    await moment(page, '收盘后 17:20')
    await at(page, 'DEMO01', '17:20:00')
    await page.keyboard.press('w')
    await page.locator('#why-experiment').click()
    const shell = page.locator('.desktop')
    await expect(shell).toHaveAttribute('data-workspace', 'experiments')
    await expect(page.locator('.cost-summary')).toContainText('4.2%')
    const review = page.locator('#review-replay')
    await review.click()
    await at(page, 'DEMO01', '10:33:01')
    await expect(shell).toHaveAttribute('data-workspace', 'market')
    for (const [key, area] of [
      ['2', 'teams'],
      ['3', 'experiments'],
      ['4', 'accounts'],
    ]) {
      await page.keyboard.press('Control+' + key)
      await at(page, 'DEMO01', '10:33:01')
      await expect(shell).toHaveAttribute('data-workspace', area)
      await expect(page.locator('.archive-flow')).not.toContainText(
        /(?<![\d.])(?:4\.2|5\.6)%|策略未过线|有效目标为 0|派给 A/,
      )
    }
    await page.keyboard.press('Escape')
    await at(page, 'DEMO01', '17:20:00')
    await expect(shell).toHaveAttribute('data-workspace', 'experiments')
    await expect(review).toBeFocused()
    await review.click()
    await at(page, 'DEMO01', '10:33:01')
    await page.keyboard.press('Control+4')
    await page.getByRole('button', { name: '回到现在', exact: true }).click()
    await at(page, 'DEMO01', '17:20:00')
    await expect(shell).toHaveAttribute('data-workspace', 'accounts')
    await expect(page.locator('.archive-flow')).toContainText('有效目标为 0')
    await screen(page, 'account-context')
  } finally {
    await close()
  }
})

// A native window may already have its new dimensions while the resize
// handler is still waiting for its next animation frame.
test('W resolves the current width even with a delayed resize notification', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    await page.evaluate(() => {
      window.addEventListener(
        'resize',
        () => {
          // Fire before React has committed the new layout.
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', bubbles: true }))
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', bubbles: true, repeat: true }))
        },
        { capture: true, once: true },
      )
    })
    const handle = await app.browserWindow(page)
    await handle.evaluate(win => win.setContentSize(720, 650))
    await handle.dispose()
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(720)
    await expect(page.getByTestId('why-panel')).toBeVisible()
    await expect(page.locator('.inspector.drawer')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('why-panel')).toHaveCount(0)
  } finally {
    await close()
  }
})

test('a delayed white cedar response cannot replace the newer selection', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    await moment(page, '收盘后 17:20')
    await at(page, 'DEMO01', '17:20:00')
    await page.keyboard.press('w')
    await expect(page.getByTestId('why-panel')).toBeVisible()
    // Hold only the completion of an otherwise real read in this test instance.
    // No response is changed and the server uses the normal validation path.
    await app.evaluate(() => {
      const base = globalThis.fetch
      const state = globalThis as typeof globalThis & { pending?: () => void; resumed?: boolean }
      globalThis.fetch = async (...args: Parameters<typeof fetch>) => {
        const response = await base(...args)
        if (new URL(response.url).pathname === '/v1/detail/DEMO03') {
          globalThis.fetch = base
          await new Promise<void>(release => {
            state.pending = release
          })
          state.resumed = true
        }
        return response
      }
    })
    await page.getByTestId('watch-DEMO03').click()
    await expect.poll(() => app.evaluate(() => Reflect.has(globalThis, 'pending'))).toBe(true)
    await page.getByTestId('watch-DEMO04').click()
    await at(page, 'DEMO04', '17:20:00')
    await app.evaluate(() => Reflect.get(globalThis, 'pending')())
    await expect.poll(() => app.evaluate(() => Reflect.get(globalThis, 'resumed'))).toBe(true)
    await page.evaluate(
      () =>
        new Promise<void>(resolve =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    )
    await at(page, 'DEMO04', '17:20:00')
    await expect(page.getByRole('figure')).toHaveAttribute('aria-label', /北榆食品/)
    await expect(page.getByTestId('why-panel')).not.toContainText(/白杉|700 股|31\.20/)
    await expect(page.locator('#why-order')).toHaveCount(0)
    await page.getByTestId('watch-DEMO03').click()
    await at(page, 'DEMO03', '17:20:00')
    await expect(page.getByTestId('headline')).toContainText('31.24')
    await page.locator('#why-order').click()
    await expect(page.getByRole('dialog')).toContainText('31.20')
    await page.keyboard.press('Escape')
    await expect(page.locator('#why-order')).toBeFocused()
  } finally {
    await close()
  }
})

test('daily brief, team lead and no-order reason each restore their own point of entry', async ({}, info) => {
  const { page, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    await moment(page, '收盘后 17:20')
    await at(page, 'DEMO01', '17:20:00')
    const shell = page.locator('.desktop')
    await page.keyboard.press('Control+2')
    await page.locator('#team-brief').click()
    const dialog = page.getByRole('dialog', { name: '当日简报' })
    await expect(dialog).toContainText('扣费后')
    await expect(dialog).toContainText('待验证')
    await screen(page, 'brief')
    const read = page.locator('#brief-replay')
    await read.click()
    await at(page, 'DEMO01', '10:33:01')
    await expect(page.locator('.origin')).toContainText('退出，回简报')
    await page.keyboard.press('Control+2')
    await page.locator('#team-brief').click()
    await expect(dialog).toContainText('尚未分派')
    await expect(dialog).not.toContainText(/已派给|4\.2%|过线|总监决定|扣费后/)
    await page.keyboard.press('Escape')
    await expect(dialog).not.toBeVisible()
    await at(page, 'DEMO01', '10:33:01')
    await page.keyboard.press('Control+4')
    await page.keyboard.press('Escape')
    await at(page, 'DEMO01', '17:20:00')
    await expect(shell).toHaveAttribute('data-workspace', 'teams')
    await expect(dialog).toContainText('总监决定暂不买入')
    await expect(read).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.locator('#team-brief')).toBeFocused()
    const lead = page.locator('#team-replay')
    await lead.click()
    await at(page, 'DEMO01', '10:33:01')
    await expect(page.locator('.origin')).toContainText('退出，回线索')
    await page.keyboard.press('Escape')
    await at(page, 'DEMO01', '17:20:00')
    await expect(lead).toBeFocused()
    await page.keyboard.press('Control+1')
    await page.keyboard.press('w')
    const why = page.locator('#why-replay')
    await why.click()
    await at(page, 'DEMO01', '10:33:01')
    await expect(page.locator('.origin')).toContainText('退出，回为什么没下单')
    await page.keyboard.press('Escape')
    await at(page, 'DEMO01', '17:20:00')
    await expect(why).toBeFocused()
  } finally {
    await close()
  }
})

test('returning to a confirmed chart never inserts an empty loading frame', async ({}, info) => {
  const { page, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    await page.getByTestId('watch-DEMO04').click()
    await at(page, 'DEMO04', '14:32:08')
    const chart = await page.locator('.financial-chart').elementHandle()
    expect(chart).not.toBeNull()
    for (const symbol of ['DEMO01', 'DEMO04', 'DEMO01']) {
      await page.getByTestId('watch-' + symbol).click()
      await at(page, symbol, '14:32:08')
      expect(
        await chart!.evaluate(el => el.isConnected && el === document.querySelector('.financial-chart')),
      ).toBe(true)
    }
    await moment(page, '10:32:59')
    await at(page, 'DEMO01', '10:32:59')
    await expect(page.getByTestId('why-panel')).not.toContainText(/5,642|派给 A|提醒刚到/)
    await chart!.dispose()
  } finally {
    await close()
  }
})

test('a correction and a catalogue-only notice stay behind their own visibility cutoffs', async ({}, info) => {
  const { page, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    await page.getByTestId('watch-DEMO05').click()
    await at(page, 'DEMO05', '14:32:08')
    await page.getByRole('radio', { name: '资料', exact: true }).click()
    const facts = page.getByLabel('个股详情')
    const source = page.locator('#facts-source')
    await expect(facts).toContainText('1.85 亿元')
    await expect(facts).toContainText('三季报更正')
    await expect(page.locator('.event-pin[aria-label*="目录可用"]')).toHaveCount(1)
    await source.click()
    const dialog = page.getByRole('dialog', { name: '资料来源' })
    await expect(dialog).toContainText('原值2.22 亿元')
    await expect(dialog).toContainText('2026-12-29 11:12:08')
    await screen(page, 'financial')
    const before = dialog.getByRole('button', { name: /回看更正前/ })
    await before.click()
    await at(page, 'DEMO05', '11:12:07')
    await expect(facts).toContainText('2.22 亿元')
    await expect(facts).not.toContainText(/更正|1\.85 亿元/)
    await page.keyboard.press('Alt+ArrowRight')
    await at(page, 'DEMO05', '11:12:08')
    await expect(facts).toContainText('1.85 亿元')
    await page.keyboard.press('Alt+ArrowLeft')
    await at(page, 'DEMO05', '11:12:07')
    await expect(facts).not.toContainText(/更正|1\.85 亿元/)
    await page.keyboard.press('Escape')
    await at(page, 'DEMO05', '14:32:08')
    await expect(before).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(source).toBeFocused()
    const announcement = facts.getByRole('button', { name: /股东大会资料目录/ })
    await announcement.click()
    const catalogue = page.getByRole('dialog', { name: /股东大会资料目录/ })
    await expect(catalogue).toContainText('2026-12-28 · 时分未知')
    await expect(catalogue).not.toContainText('2026-12-28 00:00')
    await expect(catalogue).toContainText('仅有目录权限')
    await expect(catalogue.locator('a,iframe,object,embed')).toHaveCount(0)
    await screen(page, 'catalogue')
    const link = catalogue.getByRole('button', { name: /目录可用时/ })
    await link.click()
    await at(page, 'DEMO05', '09:30:05')
    await expect(announcement).toBeVisible()
    await page.keyboard.press('Alt+ArrowLeft')
    await at(page, 'DEMO05', '09:30:04')
    await expect(facts).toContainText('暂无可用公告')
    await expect(announcement).toHaveCount(0)
    await page.keyboard.press('Escape')
    await at(page, 'DEMO05', '14:32:08')
    await expect(link).toBeFocused()
  } finally {
    await close()
  }
})
