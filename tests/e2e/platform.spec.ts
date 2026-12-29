import { test, expect } from '@playwright/test'
import { at, demo, launch, resize } from './fixture'

test('responsive thresholds and changing device scale preserve chart, stock and clock', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    const shell = page.locator('.desktop')
    for (const width of [1241, 1240, 1239, 761, 760, 759, 760, 1240]) {
      await resize(app, page, width, 757)
      await expect(shell).toHaveAttribute('data-left', String(width >= 760))
      await expect(shell).toHaveAttribute('data-right', String(width >= 1240))
      await expect(page.getByTestId('headline')).toBeInViewport()
      await expect(page.locator('.financial-chart')).toBeInViewport()
      await at(page, 'DEMO01', '14:32:08')
    }
    const protocol = await page.context().newCDPSession(page)
    for (const scale of [1.25, 2, 1]) {
      await protocol.send('Emulation.setDeviceMetricsOverride', {
        width: 1240,
        height: 757,
        deviceScaleFactor: scale,
        mobile: false,
      })
      await expect
        .poll(() =>
          page.evaluate(() => {
            const canvases = Array.from(
              document.querySelectorAll<HTMLCanvasElement>('.financial-chart canvas'),
            )
            const ratio = window.devicePixelRatio
            return canvases.length === 2 &&
              canvases.every(c => {
                const box = c.getBoundingClientRect()
                return (
                  box.width > 0 &&
                  box.height > 0 &&
                  Math.abs(c.width - box.width * ratio) <= 1 &&
                  Math.abs(c.height - box.height * ratio) <= 1
                )
              })
              ? ratio
              : -1
          }),
        )
        .toBe(scale)
      await at(page, 'DEMO01', '14:32:08')
    }
    await protocol.send('Emulation.clearDeviceMetricsOverride')
    await protocol.detach()
  } finally {
    await close()
  }
})

test('Chromium IME composition keeps shortcuts and search selection inactive until commit', async ({}, info) => {
  const { page, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    await page.evaluate(() => {
      for (const key of ['ArrowDown', 'ArrowLeft', 'w'])
        document.body.dispatchEvent(
          new KeyboardEvent('keydown', { key, isComposing: true, bubbles: true }),
        )
    })
    await at(page, 'DEMO01', '14:32:08')
    await expect(page.getByTestId('why-panel')).toHaveCount(0)
    await page.keyboard.press('Control+k')
    const combo = page.getByRole('combobox')
    await expect(combo).toBeFocused()
    const session = await page.context().newCDPSession(page)
    await session.send('Input.imeSetComposition', { text: 'bai', selectionStart: 3, selectionEnd: 3 })
    await expect(combo).toHaveValue('bai')
    await combo.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
    await expect(combo).toBeFocused()
    await expect(page.locator('#search-row-0')).toContainText('DEMO01')
    await session.send('Input.insertText', { text: '白杉' })
    await expect(combo).toHaveValue('白杉')
    await expect(page.locator('#search-row-0')).toContainText('DEMO03')
    await page.keyboard.press('Enter')
    await at(page, 'DEMO03', '14:32:08')
    await session.detach()
  } finally {
    await close()
  }
})

test('a display removal event recovers an offscreen secondary without changing its cursor', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    await page.locator('#multi-screen').click()
    await page.getByRole('radio', { name: '锁定时间' }).click()
    const opened = app.waitForEvent('window')
    await page.getByRole('button', { name: /新开副窗/ }).click()
    const child = await opened
    await at(child, 'DEMO01', '14:32:08')
    const window = await app.browserWindow(child)
    // Exercise Electron's own event handler under virtual X11. Hardware
    // unplugging, Wayland compositor policy and physical scaling are separate.
    const bounds = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea)
    await window.evaluate((win, box) => win.setPosition(box.x + box.width + 500, box.y + 50), bounds)
    await app.evaluate(({ screen }) => {
      screen.emit('display-removed', {}, screen.getPrimaryDisplay())
    })
    await expect
      .poll(() =>
        window.evaluate((win, box) => {
          const b = win.getBounds()
          return (
            b.x >= box.x &&
            b.y >= box.y &&
            b.x + b.width <= box.x + box.width &&
            b.y + b.height <= box.y + box.height
          )
        }, bounds),
      )
      .toBe(true)
    await at(child, 'DEMO01', '14:32:08')
    await expect(child.locator('.window-status')).toContainText('锁定时间')
    await window.dispose()
    await child.close()
  } finally {
    await close()
  }
})
