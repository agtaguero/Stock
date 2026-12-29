import { execFileSync } from 'node:child_process'
import { test, expect } from '@playwright/test'
import { at, demo, launch, resize, screen } from './fixture'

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
    // An ordinary child or the primary cannot use recovery to create windows.
    for (const win of [page, child]) {
      const denied = await win.evaluate(() =>
        window.guanchao
          .adaptWindow(
            {
              symbol: 'DEMO01',
              at: '14:32:08',
              library: 'demo',
              replay: false,
            },
            'time',
          )
          .then(
            () => false,
            () => true,
          ),
      )
      expect(denied).toBe(true)
    }
    expect(app.windows()).toHaveLength(2)
    const handle = await app.browserWindow(child)
    // Exercise Electron's own event handler under virtual X11. Hardware
    // unplugging, Wayland compositor policy and physical scaling are separate.
    const bounds = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea)
    await handle.evaluate((win, box) => win.setPosition(box.x + box.width + 500, box.y + 50), bounds)
    await app.evaluate(({ screen }) => {
      screen.emit('display-removed', {}, screen.getPrimaryDisplay())
    })
    await expect
      .poll(() =>
        handle.evaluate((win, box) => {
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
    await handle.dispose()
    await child.close()
  } finally {
    await close()
  }
})

test('a primary can recall only a selected detached window at matching scale', async ({}, info) => {
  test.skip(process.platform !== 'linux', 'Wayland recovery state is Linux-only')
  const { app, page, close } = await launch(info.outputPath('two-windows'))
  async function open(mode: string) {
    await page.locator('#multi-screen').click()
    await page.getByRole('radio', { name: mode }).click()
    const next = app.waitForEvent('window')
    await page.getByRole('button', { name: /新开副窗/ }).click()
    const child = await next
    await at(child, 'DEMO01', '14:32:08')
    return child
  }
  try {
    await demo(page)
    const pinned = await open('锁定证券')
    const clock = await open('锁定时间')
    await pinned.getByTestId('watch-DEMO04').click()
    await at(pinned, 'DEMO04', '14:32:08')
    await page.getByTestId('watch-DEMO03').click()
    await at(clock, 'DEMO03', '14:32:08')
    const list = () => page.evaluate(() => window.guanchao.detachedWindows())
    expect(await list()).toEqual([])
    // Simulate the notification only. Real output placement is tested separately
    // on the two disposable Sway outputs, without overriding Electron's position.
    await app.evaluate(({ screen }) => {
      const saved = process.env.WAYLAND_DISPLAY
      try {
        process.env.WAYLAND_DISPLAY = 'synthetic-removal'
        screen.emit('display-removed', {}, screen.getPrimaryDisplay())
      } finally {
        if (saved === undefined) delete process.env.WAYLAND_DISPLAY
        else process.env.WAYLAND_DISPLAY = saved
      }
    })
    const both = await list()
    expect(both.map(s => s.state?.cursor.symbol)).toEqual(['DEMO04', 'DEMO03'])
    const first = both[0]!.id
    const blocked = (target: typeof page, id: number) =>
      target.evaluate(async id => {
        try {
          await window.guanchao.recallWindow(id)
          return false
        } catch {
          return true
        }
      }, id)
    expect(await blocked(clock, first)).toBe(true)
    expect(await blocked(page, 0)).toBe(true)
    expect(await blocked(page, Number.MAX_SAFE_INTEGER)).toBe(true)
    await pinned.locator('#multi-screen').click()
    await expect.poll(async () => (await list())[0]?.state).toBeNull()
    expect(await blocked(page, first)).toBe(true)
    await pinned.keyboard.press('Escape')
    await expect.poll(async () => (await list())[0]?.state?.cursor.symbol).toBe('DEMO04')
    await page.locator('#multi-screen').click()
    const panel = page.getByRole('region', { name: '找回副窗' })
    await expect(panel.getByRole('button', { name: /找回副窗/ })).toHaveCount(2)
    await expect(panel).toContainText('DEMO04 · 14:32:08 · 锁定证券')
    await expect(panel).toContainText('DEMO03 · 14:32:08 · 锁定时间')
    await screen(page, 'detached-windows')
    const created = app.waitForEvent('window')
    await panel.getByRole('button', { name: '找回副窗 1', exact: true }).click()
    const restored = await created
    await at(restored, 'DEMO04', '14:32:08')
    await expect(restored.locator('.window-status')).toContainText('锁定证券')
    await expect.poll(() => pinned.isClosed()).toBe(true)
    await expect.poll(() => app.windows().length).toBe(3)
    await expect.poll(async () => (await list()).map(s => s.id)).toEqual([both[1]!.id])
    expect(await blocked(page, first)).toBe(true)
    expect(clock.isClosed()).toBe(false)
    await at(clock, 'DEMO03', '14:32:08')
    await page.keyboard.press('Escape')
    await page.getByTestId('watch-DEMO02').click()
    await at(clock, 'DEMO02', '14:32:08')
    await at(restored, 'DEMO04', '14:32:08')
    await clock.close()
    await expect.poll(list).toEqual([])
    await restored.close()
  } finally {
    await close()
  }
})

test('stock and replay transitions change presentation only and respect reduced motion', async ({}, info) => {
  const { page, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    // Log the browser's own animation timings even when the driver is slower
    // than a 180 ms transition. Never replace the app clock or animation API.
    const ledger = await page.evaluateHandle(() => {
      const ledger = new Map<string, number>()
      function record() {
        for (const a of document.getAnimations()) {
          const name = a instanceof CSSAnimation ? a.animationName : a.id
          if (name) ledger.set(name, Number(a.effect?.getTiming().duration))
        }
        requestAnimationFrame(record)
      }
      record()
      return ledger
    })
    const timings = () => ledger.evaluate(values => Object.fromEntries(values))
    await page.getByTestId('watch-DEMO04').click()
    await at(page, 'DEMO04', '14:32:08')
    await expect.poll(timings).toMatchObject({ 'stock-series-enter': 180 })
    await page.keyboard.press('Alt+ArrowLeft')
    await at(page, 'DEMO04', '14:32:07')
    await expect.poll(timings).toMatchObject({ 'replay-enter': 240 })
    await page.getByRole('button', { name: '回到现在', exact: true }).click()
    await at(page, 'DEMO04', '14:32:08')
    await page.keyboard.press('Control+,')
    await page.getByRole('checkbox', { name: '减少动态效果' }).check()
    await page.keyboard.press('Escape')
    await ledger.evaluate(values => values.clear())
    await page.getByTestId('watch-DEMO01').click()
    await at(page, 'DEMO01', '14:32:08')
    await expect(page.getByTestId('headline')).toContainText('35.58')
    await page.keyboard.press('Alt+ArrowLeft')
    await at(page, 'DEMO01', '14:32:07')
    expect((await timings())['stock-series-enter'] ?? 0).toBe(0)
    expect((await timings())['replay-enter'] ?? 0).toBe(0)
    await expect(page.locator('.replay-actions')).toHaveCSS('animation-duration', '0s')
  } finally {
    await close()
  }
})

test('the packaged X11 window uses the P1 desktop identity', async ({}, info) => {
  test.skip(
    process.platform !== 'linux' || !process.env.DISPLAY || !process.env.GUANCHAO_APP,
    'This check needs the Linux package on an X11 test display.',
  )
  const { app, page, close } = await launch(info.outputPath('window-identity'))
  try {
    await demo(page)
    const main = await app.browserWindow(page)
    const id = await main.evaluate(win => win.getNativeWindowHandle().readUInt32LE(0))
    await main.dispose()
    const prop = execFileSync('xprop', ['-id', String(id), 'WM_CLASS'], {
      encoding: 'utf8',
      timeout: 5000,
    })
    expect(prop.trim()).toMatch(/= "guanchao-stock-p1", "guanchao-stock-p1"$/)
  } finally {
    await close()
  }
})
