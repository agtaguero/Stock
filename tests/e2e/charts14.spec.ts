import { test, expect, type Page } from '@playwright/test'
import { launch, demo, at, resize, screen } from './fixture'

async function candles(page: Page) {
  await page.getByRole('radio', { name: '日 K', exact: true }).click()
  await expect(page.locator('.financial-chart')).toHaveAttribute('data-period', 'day')
}

async function noCrossing(page: Page) {
  return page.locator('.chart-body').evaluate(chart => {
    const box = chart.getBoundingClientRect()
    const water = box.top + parseFloat(getComputedStyle(chart).getPropertyValue('--water-y'))
    const tags = Array.from(
      chart.querySelectorAll('.chart-end b, .chart-tick, .chart-reference, .moon-grab b'),
    )
    const problems: string[] = []
    for (const [i, tag] of tags.entries()) {
      const a = tag.getBoundingClientRect()
      if (a.left < box.left || a.right > box.right || a.top > box.bottom || a.bottom < box.top)
        problems.push('clipped ' + tag.textContent)
      if (a.top < water && a.bottom > water) problems.push('baseline ' + tag.textContent)
      for (const later of tags.slice(i + 1)) {
        const b = later.getBoundingClientRect()
        if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top)
          problems.push(tag.textContent + '/' + later.textContent)
      }
    }
    return problems
  })
}

test('日 K 以光标为锚点缩放，按股票和观察状态记忆视野，键盘选参考日', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    await resize(app, page, 1440, 900)
    await candles(page)
    const figure = page.locator('.financial-chart')
    const range = page.locator('.candle-range')
    const basis = page.getByRole('slider', { name: 'K 线参考日' })
    await expect(figure).toHaveAttribute('data-count', '80')
    await expect(range).toContainText('2026-12-29 · 80 根')
    await expect(basis).toHaveAttribute('aria-valuenow', '1')
    await basis.press('ArrowRight')
    await expect(basis).toHaveAttribute('aria-valuenow', '2')
    await at(page, 'DEMO01', '14:32:08')
    await basis.press('End')
    await expect(basis).toHaveAttribute('aria-valuenow', '79')
    await basis.press('Home')
    await screen(page, 'p14-candles')
    const { x, y, width } = (await page.locator('.chart-body').boundingBox())!
    const anchorX = x + width * 0.44
    await page.mouse.move(anchorX, y + 130)
    const readout = page.locator('.hover-box b')
    await expect(readout).toBeVisible()
    const date = (await readout.textContent())!
    await page.mouse.wheel(0, -100)
    await expect(figure).toHaveAttribute('data-count', '64')
    await expect(readout).toHaveText(date)
    await page.mouse.click(anchorX, y + 130)
    await expect(basis).toContainText(date)
    const selected = await range.textContent()
    await page.mouse.move(anchorX, y + 130)
    await page.mouse.down()
    await page.mouse.move(anchorX + 88, y + 130, { steps: 5 })
    await page.mouse.up()
    await expect(range).not.toHaveText(selected!)
    const panned = await range.textContent()
    await page.getByTestId('watch-DEMO03').click()
    await at(page, 'DEMO03', '14:32:08')
    await expect(figure).toHaveAttribute('data-count', '80')
    await page.getByTestId('watch-DEMO01').click()
    await at(page, 'DEMO01', '14:32:08')
    await expect(range).toHaveText(panned!)
    await page.getByRole('button', { name: '最新', exact: true }).click()
    await expect(range).toContainText('2026-12-29 · 64 根')
    await page.locator('#time-display').click()
    await page.getByLabel('回看时间').fill('10:32:59')
    await page.getByRole('button', { name: '开始回看' }).click()
    await at(page, 'DEMO01', '10:32:59')
    await candles(page)
    await expect(figure).toHaveAttribute('data-count', '80')
    await expect(figure).toContainText('末根未收齐')
    await page.getByRole('button', { name: '全部', exact: true }).click()
    await expect(figure).toHaveAttribute('data-count', '483')
    await page.getByRole('button', { name: '还原图表' }).click()
    await expect(range).toContainText('2026-12-29 · 80 根')
    await page.getByRole('button', { name: '回到现在', exact: true }).click()
    await at(page, 'DEMO01', '14:32:08')
    await candles(page)
    await expect(range).toContainText('2026-12-29 · 64 根')
    await page.getByRole('button', { name: '查看图表数据表' }).click()
    await expect(page.getByRole('dialog')).toContainText('共 483 条')
    await page.keyboard.press('Escape')
    await resize(app, page, 430, 720)
    await expect.poll(() => noCrossing(page)).toEqual([])
    await expect(page.getByRole('button', { name: '查看图表数据表' })).toBeInViewport()
  } finally {
    await close()
  }
})

test('比较表区分缺数，曲线可锁定和按键解锁，端点标签在窄窗不重叠', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    await resize(app, page, 1440, 900)
    await page.locator('#compare').click()
    await page.getByText('四股演示 · 14:32:00', { exact: true }).click()
    await at(page, 'DEMO01', '14:32:00')
    await expect(page.locator('.desktop')).toHaveAttribute('data-right', 'false')
    const rows = page.locator('.compare-table tbody tr')
    await expect(rows).toHaveCount(4)
    await expect(rows.nth(0).locator('td').first()).toHaveText('35.58')
    await expect(rows.nth(0).locator('td').nth(2)).toHaveText('+4.19%')
    await expect(rows.nth(0).locator('td').nth(3)).toHaveText('+7.07%')
    await expect(rows.nth(0).locator('td').nth(4)).toHaveText('1.21')
    await expect(rows.nth(1).locator('td').nth(2)).toHaveText('—')
    await expect(rows.nth(1).locator('td').nth(3)).toHaveText('—')
    await expect(rows.nth(1).locator('td').nth(4)).toHaveText('—')
    await expect(page.locator('.compare-method')).toContainText('松云材料缺日线')
    const legend = page.getByRole('group', { name: '比较图例' }).getByRole('button')
    await expect(legend).toHaveCount(4)
    for (const name of ['澄远动力', '松云材料', '白杉光学', '北榆食品'])
      await expect(page.locator('.chart-end b').filter({ hasText: name })).toHaveCount(1)
    await screen(page, 'p14-comparison')
    await legend.nth(2).hover()
    await expect(legend.nth(2)).toHaveAttribute('aria-pressed', 'false')
    await expect(rows.nth(2)).toHaveAttribute('data-active', 'true')
    await legend.nth(2).click()
    await expect(legend.nth(2)).toHaveAttribute('aria-pressed', 'true')
    await legend.first().hover()
    await expect(rows.first()).toHaveAttribute('data-active', 'true')
    await page.mouse.move(60, 40)
    await expect(rows.nth(2)).toHaveAttribute('data-active', 'true')
    await expect(page.locator('.chart-end.endpoint-0')).toHaveCSS('opacity', '0.3')
    await legend.nth(2).click()
    await expect(legend.nth(2)).toHaveAttribute('aria-pressed', 'false')
    await expect(page.locator('.chart-end.endpoint-0')).toHaveCSS('opacity', '1')
    await legend.nth(2).press('ArrowRight')
    await expect(legend.nth(3)).toBeFocused()
    await at(page, 'DEMO01', '14:32:00')
    await page.keyboard.press('Enter')
    await expect(legend.nth(3)).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('Escape')
    await expect(legend.nth(3)).toHaveAttribute('aria-pressed', 'false')
    const body = page.locator('.chart-body')
    await body.hover({ position: { x: 160, y: 120 } })
    await expect(page.locator('.compare-readout')).toContainText('北榆食品')
    await expect(page.locator('.compare-readout')).toContainText('澄远动力')
    await page.mouse.move(60, 40)
    for (const large of [false, true]) {
      if (large) {
        await page.keyboard.press('Control+,')
        await page.getByRole('radio', { name: '深色' }).click()
        await page.getByRole('radio', { name: '130%' }).click()
        await page.keyboard.press('Escape')
      }
      for (const [w, h] of [
        [1440, 900],
        [1180, 757],
        [780, 680],
        [430, 720],
      ]) {
        await resize(app, page, w, h)
        await expect.poll(() => noCrossing(page)).toEqual([])
        await expect
          .poll(() => page.locator('main').evaluate(m => m.scrollWidth <= m.clientWidth))
          .toBe(true)
        if (large && w === 430) await screen(page, 'p14-comparison-narrow')
      }
    }
    await resize(app, page, 1600, 900)
    await page.getByRole('button', { name: '退出比较', exact: true }).click()
    await at(page, 'DEMO01', '14:32:08')
    await expect(page.locator('.desktop')).toHaveAttribute('data-right', 'true')
  } finally {
    await close()
  }
})

test('主窗重启保留日 K 根数、日期和参考，副窗独立调整', async ({}, info) => {
  const profile = info.outputPath('profile')
  let session = await launch(profile)
  let saved: string
  let basis: string
  try {
    const { app, page } = session
    await demo(page)
    await candles(page)
    const controls = page.getByRole('group', { name: '调整 K 线视野' })
    await controls.getByRole('button', { name: '放大图表' }).click()
    await controls.getByRole('button', { name: '向前平移' }).click()
    const pick = page.getByRole('slider', { name: 'K 线参考日' })
    await pick.press('ArrowRight')
    await expect(pick).toHaveAttribute('aria-valuenow', '2')
    const range = page.locator('.candle-range')
    await expect(range).toContainText('64 根')
    saved = (await range.textContent())!
    basis = (await pick.getAttribute('aria-valuetext'))!
    await page.locator('#multi-screen').click()
    await page.getByRole('radio', { name: '跟随主窗' }).click()
    const opened = app.waitForEvent('window')
    await page.getByRole('button', { name: /新开副窗/ }).click()
    const child = await opened
    await at(child, 'DEMO01', '14:32:08')
    await candles(child)
    await expect(child.locator('.candle-range')).toContainText('80 根')
    await child.getByRole('button', { name: '全部', exact: true }).click()
    await expect(child.locator('.candle-range')).toContainText('483 根')
    await child.close()
    await page.getByRole('radio', { name: '周 K', exact: true }).click()
    await expect(page.locator('.financial-chart')).toHaveAttribute('data-period', 'week')
    await candles(page)
    await expect(range).toHaveText(saved)
  } finally {
    await session.close()
  }
  session = await launch(profile)
  try {
    const { page } = session
    await demo(page)
    await candles(page)
    await expect(page.locator('.candle-range')).toHaveText(saved)
    await expect(page.getByRole('slider', { name: 'K 线参考日' })).toHaveAttribute(
      'aria-valuetext',
      basis,
    )
  } finally {
    await session.close()
  }
})

test('换尺时首帧使用新刻度，300 毫秒过渡与减少动态模式均保持涨停价可见', async ({}, info) => {
  const { page, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.locator('#time-display').click()
    await page.getByLabel('回看时间').fill('11:20:08')
    await page.getByRole('button', { name: '开始回看' }).click()
    await at(page, 'DEMO01', '11:20:08')
    const ledger = await page.evaluateHandle(() => {
      const state = { durations: new Set<number>(), frames: 0, clipped: 0 }
      function read() {
        const chart = document.querySelector('.financial-chart')
        if (chart?.getAttribute('aria-label')?.includes('尺度 ±10%')) {
          const body = chart.querySelector('.chart-body')?.getBoundingClientRect()
          const end = chart.querySelector('.chart-end i')?.getBoundingClientRect()
          if (body?.width && body?.height) {
            state.frames++
            if (!end || end.top < body.top || end.bottom > body.bottom) state.clipped++
          }
        }
        for (const a of document.getAnimations()) {
          if (a.id === 'stock-scale-enter') state.durations.add(Number(a.effect?.getTiming().duration))
        }
        requestAnimationFrame(read)
      }
      read()
      return state
    })
    const timing = () => ledger.evaluate(state => Array.from(state.durations))
    await page.getByTestId('watch-DEMO13').click()
    await at(page, 'DEMO13', '11:20:08')
    await expect.poll(timing).toEqual([300])
    await screen(page, 'p14-scale')
    expect(await ledger.evaluate(s => s.frames)).toBeGreaterThan(0)
    expect(await ledger.evaluate(s => s.clipped)).toBe(0)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await ledger.evaluate(s => s.durations.clear())
    await page.getByTestId('watch-DEMO01').click()
    await at(page, 'DEMO01', '11:20:08')
    await expect(page.locator('.toast')).toContainText('±3%')
    await page.getByTestId('watch-DEMO13').click()
    await at(page, 'DEMO13', '11:20:08')
    await expect(page.locator('.toast')).toContainText('±10%')
    await screen(page, 'p14-scale-reduced')
    expect(await timing()).toEqual([])
    expect(await ledger.evaluate(s => s.clipped)).toBe(0)
    await ledger.dispose()
  } finally {
    await close()
  }
})
