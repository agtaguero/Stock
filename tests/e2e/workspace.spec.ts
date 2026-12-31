import { readFile } from 'node:fs/promises'
import { test, expect } from '@playwright/test'
import { launch, demo, at, moment, screen, resize } from './fixture'

test('fresh library, keyboard search, persistence, restart and sandbox', async ({}, info) => {
  const home = info.outputPath('profile')
  let session = await launch(home)
  let identity: string | undefined
  try {
    const { page } = session
    await expect(page.getByText('从第一只自选股开始')).toBeVisible()
    await screen(page, 'empty')
    if (process.platform === 'linux' && process.env.GUANCHAO_TEST_CONTAINER !== '1') {
      const protection = await session.app.evaluate(({ app, BrowserWindow }) => ({
        disabled: app.commandLine.hasSwitch('no-sandbox'),
        renderer: BrowserWindow.getAllWindows()[0].webContents.getOSProcessId(),
      }))
      expect(protection.disabled).toBe(false)
      const processStatus = await readFile(`/proc/${protection.renderer}/status`, 'utf8')
      expect(processStatus.match(/^Seccomp:\s+(\d+)$/m)?.[1]).toBe('2')
      expect(processStatus.match(/^NoNewPrivs:\s+(\d+)$/m)?.[1]).toBe('1')
    }
    expect(await page.evaluate(() => typeof (window as unknown as { require?: unknown }).require)).toBe(
      'undefined',
    )
    const state = await page.evaluate(() => window.guanchao.status())
    identity = state.database
    expect(state.location).toBe('local')
    expect(state.ai || state.trading).toBe(false)
    expect(JSON.stringify(state)).not.toMatch(/token|bearer/i)
    await page.keyboard.press('Control+k')
    await page.getByRole('combobox').fill('澄远')
    await page.getByRole('button', { name: '加入自选 澄远动力' }).click()
    await at(page, 'DEMO01', '14:32:08')
    await page.getByRole('button', { name: '设置提醒', exact: true }).click()
    await page.getByLabel('价格阈值').fill('35.60')
    await page.getByRole('button', { name: '添加', exact: true }).click()
    await expect(page.locator('dialog')).toContainText('35.6')
    await page.keyboard.press('Escape')
  } finally {
    await session.close()
  }
  session = await launch(home)
  try {
    const { page } = session
    await at(page, 'DEMO01', '14:32:08')
    expect((await page.evaluate(() => window.guanchao.status())).database).toBe(identity)
    const personal = await page.evaluate(() => window.guanchao.preferences('personal'))
    expect(personal.groups[0].symbols).toEqual(['DEMO01'])
    expect(personal.alerts[0]).toMatchObject({ value: 35.6, once: true })
    const demoLibrary = await page.evaluate(() => window.guanchao.preferences('demo'))
    expect(demoLibrary.groups[0].symbols).toHaveLength(13)
    expect(demoLibrary.alerts).toEqual([])
  } finally {
    await session.close()
  }
})

test('four clock states are reversible and never leak orders or future volume', async ({}, info) => {
  const { page, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    await expect(page.getByTestId('headline')).toContainText('35.58')
    await screen(page, 'market')
    await page.keyboard.press('w')
    const why = page.getByTestId('why-panel')
    await expect(why).toContainText('还在研究')
    await screen(page, 'why')
    for (const [time, visible, hidden] of [
      ['10:32:59', '5,598', '5,642|提醒刚到|已派给'],
      ['10:33:00', '5,642', '提醒刚到|已派给'],
      ['10:33:01', '提醒刚到', '已派给|完成报告'],
      ['10:33:05', '已派给', '已完成报告|策略扣费后'],
      ['10:33:01', '提醒刚到', '已派给|完成报告'],
      ['10:33:00', '5,642', '提醒刚到|已派给'],
      ['10:32:59', '5,598', '5,642|提醒刚到|已派给'],
    ]) {
      await moment(page, time)
      await at(page, 'DEMO01', time)
      await expect(why).toContainText(visible)
      await expect(why).not.toContainText(new RegExp(hidden))
      await screen(page, 'replay-' + time.replaceAll(':', ''))
    }
    await page.getByRole('button', { name: '回到现在', exact: true }).click()
    await at(page, 'DEMO01', '14:32:08')
  } finally {
    await close()
  }
})

test('missing day data, rapid switches and partial fills stay with the selected security', async ({}, info) => {
  const { page, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    await moment(page, '收盘后 17:20')
    await page.getByTestId('watch-DEMO02').click()
    await at(page, 'DEMO02', '17:20:00')
    await expect(page.getByTestId('headline')).toContainText('23.54')
    await page.keyboard.press('w')
    await page.getByRole('radio', { name: '日 K', exact: true }).click()
    await expect(page.getByRole('radio', { name: '分时', exact: true })).toBeChecked()
    await at(page, 'DEMO02', '17:20:00')
    await page.getByRole('button', { name: '指标', exact: true }).click()
    await page.getByRole('checkbox', { name: /MA 5/ }).check()
    await page.getByRole('button', { name: '完成', exact: true }).click()
    await expect(page.locator('.indicator-strip')).toContainText('MA 5')
    await page.locator('#compare').click()
    await page.getByText('四股演示 · 14:32:00', { exact: true }).click()
    await at(page, 'DEMO01', '14:32:00')
    await page.keyboard.press('Escape')
    await at(page, 'DEMO02', '17:20:00')
    await expect(page.getByTestId('headline')).toContainText('23.54')
    await page.locator('#why-topic').click()
    await expect(page.locator('dialog')).toContainText(/12 月 23 日|12-23/)
    await page.keyboard.press('Escape')
    for (const id of ['03', '04', '03', '04', '03']) await page.getByTestId('watch-DEMO' + id).click()
    await at(page, 'DEMO03', '17:20:00')
    await page.locator('#why-order').click()
    await expect(page.locator('dialog')).toContainText('700')
    await expect(page.locator('dialog')).toContainText('31.20')
    await screen(page, 'partial-order')
    await page.keyboard.press('Escape')
    await page.getByTestId('watch-DEMO04').click()
    await at(page, 'DEMO04', '17:20:00')
    await expect(page.locator('#why-order')).toHaveCount(0)
    await expect(page.getByTestId('why-panel')).not.toContainText('700 股')
    await page.locator('#compare').click()
    await page.getByText('四股演示 · 14:32:00', { exact: true }).click()
    await at(page, 'DEMO01', '14:32:00')
    await screen(page, 'compare')
    await page.keyboard.press('Escape')
    await at(page, 'DEMO04', '17:20:00')
  } finally {
    await close()
  }
})

test('secondary window follows the clock and locks its own symbol', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    await page.keyboard.press('Control+,')
    await page.getByText('多屏与副窗', { exact: true }).click()
    await page.getByRole('radio', { name: '锁定证券' }).click()
    const childReady = app.waitForEvent('window')
    await page.getByRole('button', { name: /新开副窗/ }).click()
    const other = await childReady
    await at(other, 'DEMO01', '14:32:08')
    expect(await page.evaluate(async () => (await window.guanchao.status()).instance)).toBe(
      await other.evaluate(async () => (await window.guanchao.status()).instance),
    )
    await page.getByTestId('watch-DEMO03').click()
    await at(page, 'DEMO03', '14:32:08')
    await page.locator('#time-display').click()
    await page.getByLabel('回看时间').fill('10:33:05')
    await page.getByRole('button', { name: '开始回看' }).click()
    await at(page, 'DEMO03', '10:33:05')
    await at(other, 'DEMO01', '10:33:05')
    await other.close()
    await expect.poll(() => app.windows().length).toBe(1)
  } finally {
    await close()
  }
})

test('local data centre, validation, batch publishing and isolated checks', async ({}, info) => {
  const { page, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    await page.locator('#settings-data').click()
    const centre = page.getByRole('dialog')
    await centre.getByRole('button', { name: '生成日线' }).click()
    await expect(centre).toContainText('5,796')
    await centre.getByRole('button', { name: '复算日线' }).click()
    await expect(centre).toContainText('2.0583%')
    await centre.getByRole('button', { name: '生成分钟' }).click()
    await expect(centre).toContainText('19,278', { timeout: 18000 })
    await centre.getByRole('button', { name: '复算分钟' }).click()
    await expect(centre).toContainText('8.06 倍')
    await centre.getByText('复算三日样本', { exact: true }).click()
    await expect(centre).toContainText('11 元')
    await screen(page, 'data-centre')
    await centre.getByRole('radio', { name: '质量检查' }).click()
    await expect(centre).toContainText('收盘价冲突')
    await centre.getByRole('radio', { name: '后台连接' }).click()
    await expect(centre).toContainText('本机后台')
  } finally {
    await close()
  }
})

test('incremental playback, four workspaces and compact mode', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    await page.getByRole('button', { name: '播放演示', exact: true }).click()
    await expect(page.locator('.desktop')).not.toHaveAttribute('data-at', '14:32:08')
    await page.getByRole('button', { name: '暂停演示', exact: true }).click()
    const time = await page.locator('.desktop').getAttribute('data-at')
    for (const [key, area] of [
      ['2', 'teams'],
      ['3', 'experiments'],
      ['4', 'accounts'],
      ['1', 'market'],
    ]) {
      await page.keyboard.press('Control+' + key)
      await expect(page.locator('.desktop')).toHaveAttribute('data-workspace', area)
      await expect(page.locator('.desktop')).toHaveAttribute('data-at', time!)
    }
    await resize(app, page, 720, 650)
    await expect(page.getByTestId('headline')).toBeVisible()
    await page.keyboard.press('w')
    await expect(page.getByTestId('why-panel')).toBeVisible()
    await screen(page, 'compact')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('why-panel')).not.toBeVisible()
  } finally {
    await close()
  }
})

test('5,000 quotes and 5,000 history records stay interactive during offline work', async ({}, info) => {
  const { page, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    await page.locator('#settings-data').click()
    await page.getByRole('button', { name: '打开行情负载检查' }).click()
    const sheet = page.getByRole('dialog', { name: '行情负载检查' })
    await expect(sheet).toContainText('5,000 条报价和 5,000 根日 K')
    await expect(page.locator('#load-current')).toHaveAttribute('data-symbol', 'TEST0001')
    await page.locator('#load-stress').click()
    const query = page.locator('#load-query')
    await query.fill('TEST5000')
    await expect(page.locator('#load-row-TEST5000')).toBeVisible()
    await page.locator('#load-star-TEST5000').click()
    await page.locator('#load-watch').click()
    await expect(page.locator('#load-current')).toHaveAttribute('data-symbol', 'TEST5000')
    await page.locator('#load-star-TEST5000').click()
    await expect(page.locator('#load-row-TEST5000')).toHaveCount(0)
    await query.fill('')
    await expect(page.locator('#load-stress')).toHaveAttribute('data-phase', 'done')
    await page.locator('#load-all').click()
    await page.locator('#load-row-TEST0002').click()
    await expect(page.locator('#load-current')).toHaveAttribute('data-symbol', 'TEST0002')
    await screen(page, 'load')
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
    const centre = page.getByRole('dialog', { name: '数据中心', exact: true })
    await expect(centre).toBeVisible()
    const reopen = centre.getByRole('button', { name: '打开行情负载检查' })
    await expect(reopen).toBeEnabled()
    await expect(reopen).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(sheet).toBeVisible()
    await sheet.getByRole('button', { name: '完成', exact: true }).click()
    await expect(sheet).toHaveCount(0)
    await expect(reopen).toBeEnabled()
    await expect(reopen).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.locator('dialog[open]')).toHaveCount(0)
    expect(
      (await page.evaluate(() => window.guanchao.preferences('demo'))).groups[0].symbols.length,
    ).toBe(13)
  } finally {
    await close()
  }
})

test('quality replay isolates delayed, missing, suspended and backfilled prices from the quote screen', async ({}, info) => {
  const { page, app, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    await page.locator('#settings-data').click()
    await page.getByRole('radio', { name: '质量检查' }).click()
    const replay = page.getByRole('region', { name: '行情来源回放' })
    const slider = replay.getByRole('slider')
    await expect(replay).toContainText('缺少简称，价格有效')
    await expect(replay).toContainText('本次采纳')
    await replay.getByRole('button', { name: '下一笔输入' }).click()
    await expect(replay).toContainText('10.02 元')
    await slider.press('ArrowRight')
    await expect(replay).toContainText('主源迟到')
    await expect(replay).toContainText('9.99 元')
    await expect(replay).toContainText('10.02 元')
    for (const title of ['主源限流', '备用源也超时', '第一次恢复检查', '备用源报价已确认', '事后补录']) {
      await slider.press('ArrowRight')
      await expect(replay).toContainText(title)
    }
    await expect(replay).toContainText('10.01 元')
    await expect(replay).toContainText('10.04 元')
    await expect(replay).toContainText('10:00:06')
    await expect(replay).toContainText('10:00:18')
    await screen(page, 'quality')
    await slider.press('ArrowLeft')
    await expect(replay).toContainText('备用源报价已确认')
    await expect(replay).not.toContainText(/10\.01|10:00:18|事后补录/)
    await resize(app, page, 430, 720)
    for (const title of ['事后补录', '本次缺价', '交易状态未知', '已确认停牌']) {
      await slider.press('ArrowRight')
      await expect(replay).toContainText(title)
      await expect(replay).toContainText('本次未采纳')
    }
    await expect.poll(() => replay.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await screen(page, 'quality-narrow')
    await slider.press('End')
    await expect(replay).toContainText('主源报价已确认')
    await expect(replay).toContainText('10.11 元')
    await expect(replay.getByRole('button', { name: '下一笔输入' })).toBeDisabled()
    await page.keyboard.press('Escape')
    await at(page, 'DEMO01', '14:32:08')
    await expect(page.getByTestId('headline')).toHaveAttribute('aria-label', /35\.58/)
    expect((await page.evaluate(() => window.guanchao.status())).subscriptions).toBe(0)
  } finally {
    await close()
  }
})

test('a limit-up expands the shared scale while the horizon holds and no ask is invented', async ({}, info) => {
  const { page, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    await page.locator('#time-display').click()
    await page.getByLabel('回看时间').fill('11:20:08')
    await page.getByRole('button', { name: '开始回看' }).click()
    await at(page, 'DEMO01', '11:20:08')
    await page.getByRole('radio', { name: '盘口', exact: true }).click()
    const chart = page.locator('.financial-chart')
    const horizon = () =>
      chart.evaluate(element => {
        const body = element.querySelector('.chart-body')!
        return (
          body.getBoundingClientRect().top +
          parseFloat(getComputedStyle(element).getPropertyValue('--water-y'))
        )
      })
    await expect(chart).toHaveAttribute('aria-label', /尺度 ±3%/)
    const start = await horizon()
    await page.getByTestId('watch-DEMO13').click()
    await at(page, 'DEMO13', '11:20:08')
    await expect(chart).toHaveAttribute('aria-label', /晨屿科技 .*尺度 ±10%/)
    await expect(page.locator('.toast')).toContainText('±10%')
    await expect(page.getByText('涨停 · 卖盘无报价')).toBeVisible()
    await expect(page.getByTestId('headline')).toContainText('20.24')
    await expect
      .poll(() => chart.evaluate(element => element.querySelector('canvas')!.width))
      .toBeGreaterThan(0)
    await expect
      .poll(() =>
        chart.evaluate(element => {
          const clock = element.querySelector('.moon-grab b')!.getBoundingClientRect()
          const label = element.querySelector('.chart-end b')!.getBoundingClientRect()
          const pin = element.querySelector('.chart-end i')!.getBoundingClientRect()
          return Math.min(label.top, pin.top) - clock.bottom
        }),
      )
      .toBeGreaterThan(4)
    await screen(page, 'limit-up')
    await expect.poll(async () => Math.abs((await horizon()) - start)).toBeLessThanOrEqual(1)
    await page.getByTestId('watch-DEMO01').click()
    await at(page, 'DEMO01', '11:20:08')
    await expect(page.locator('.toast')).toContainText('±3%')
    await expect.poll(async () => Math.abs((await horizon()) - start)).toBeLessThanOrEqual(1)
    await expect(page.getByText('涨停 · 卖盘无报价')).not.toBeVisible()
  } finally {
    await close()
  }
})

test('continuous 5,000-quote updates keep the selected stock, scroll position and input focus', async ({}, info) => {
  const { page, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    await page.locator('#settings-data').click()
    await page.getByRole('button', { name: '打开行情负载检查' }).click()
    await expect(page.locator('#load-watch')).toContainText('300')
    const clock = page.locator('#load-time')
    const toggle = page.locator('#load-play')
    const panel = page.locator('#load-current')
    const row = page.locator('#load-row-TEST0001')
    await expect(clock).toHaveText('14:32:08')
    await expect(panel.locator('.load-title b')).toHaveText('9.95')
    await toggle.click()
    await page.locator('#load-stress').click()
    const search = page.locator('#load-query')
    await search.focus()
    await expect
      .poll(async () => Number(await clock.getAttribute('data-sequence')))
      .toBeGreaterThanOrEqual(2)
    await expect(search).toBeFocused()
    const sample = () =>
      page.evaluate(() => {
        const time = document.querySelector('#load-time')?.textContent
        const current = document.querySelector<HTMLElement>('#load-current')
        const stock = document.querySelector<HTMLElement>('#load-row-' + current?.dataset.symbol)
        const price = current?.querySelector('.load-title b')?.textContent
        return (
          !!time &&
          time === current?.dataset.time &&
          time === stock?.dataset.time &&
          !!price &&
          stock?.textContent?.includes(price)
        )
      })
    await expect.poll(sample).toBe(true)
    await row.hover()
    const scroll = page.locator('.load-scroll')
    await page.mouse.wheel(0, 1600)
    await expect.poll(() => scroll.evaluate(e => e.scrollTop)).toBeGreaterThan(500)
    const before = Number(await clock.getAttribute('data-sequence'))
    await expect
      .poll(async () => Number(await clock.getAttribute('data-sequence')))
      .toBeGreaterThan(before)
    expect(await scroll.evaluate(e => e.scrollTop)).toBeGreaterThan(500)
    await search.fill('TEST5000')
    await expect(panel).toHaveAttribute('data-symbol', 'TEST5000')
    await expect.poll(sample).toBe(true)
    await search.fill('TEST0007')
    await expect(panel).toHaveAttribute('data-symbol', 'TEST0007')
    await expect.poll(sample).toBe(true)
    await expect(page.locator('#load-stress')).toHaveAttribute('data-phase', 'done')
    await toggle.click()
    const paused = await clock.textContent()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await search.fill('')
    await page.locator('#load-watch').click()
    await screen(page, 'load-ticks')
    await expect(clock).toHaveText(paused!)
    await toggle.click()
    await expect.poll(() => clock.textContent()).not.toBe(paused)
    await expect.poll(sample).toBe(true)
    await page.keyboard.press('Escape')
    await at(page, 'DEMO01', '14:32:08')
    expect((await page.evaluate(() => window.guanchao.status())).subscriptions).toBe(0)
  } finally {
    await close()
  }
})
