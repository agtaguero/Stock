import { expect, test, type Page } from '@playwright/test'
import { at, demo, holdResize, launch, moment, resize, screen } from './fixture'

const radio = (page: Page, name: string) => page.getByRole('radio', { name, exact: true })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
async function replay(page: Page, value: string) {
  await page.locator('#time-display').click()
  await page.getByLabel('回看时间').fill(value)
  await button(page, '开始回看').click()
  await at(page, 'DEMO01', value)
}
async function area(page: Page, name: string) {
  await expect(page.locator('.desktop')).toHaveAttribute('data-workspace', name)
}
async function fits(page: Page) {
  const overflow = await page
    .locator('#main,.archive-flow,.info-scroll,.search-results')
    .evaluateAll(nodes =>
      nodes
        .filter(node => node.scrollWidth > node.clientWidth + 1)
        .map(n => [n.className, n.clientWidth, n.scrollWidth]),
    )
  expect(overflow).toEqual([])
}

test('review navigation follows the ordered clock in both directions within each workspace', async ({}, info) => {
  const { page, close } = await launch(info.outputPath('clock'))
  try {
    await demo(page)
    await moment(page, '收盘后 17:20')
    await page.keyboard.press('Control+2')
    await area(page, 'teams')
    await replay(page, '10:33:05')
    await area(page, 'teams')
    await expect(page.locator('.team-list')).toContainText('待开始')
    await expect(page.locator('.team-list')).not.toContainText(
      /已完成|10:34:08|15:20|总监决定|验证未过线/,
    )
    const positions = ['10:33:05', '10:34:08', '14:24:00', '15:20:00', '16:20:00', '17:20:00']
    for (const time of positions.slice(1)) {
      await button(page, '下一时刻').click()
      await at(page, 'DEMO01', time)
      await area(page, 'teams')
      if (time === '15:20:00') {
        await expect(page.locator('.team-list')).toContainText('验证未过线')
        await expect(page.locator('.archive-flow')).not.toContainText('总监决定暂不买入')
      }
    }
    await screen(page, 'p14-teams-replay')
    for (const time of positions.slice(0, -1).reverse()) {
      await page.keyboard.press('Shift+ArrowLeft')
      await at(page, 'DEMO01', time)
      await area(page, 'teams')
    }
    for (const [key, workspace] of [
      ['3', 'experiments'],
      ['4', 'accounts'],
    ]) {
      await page.keyboard.press('Control+' + key)
      await area(page, workspace)
      await page.keyboard.press('Shift+ArrowRight')
      await at(page, 'DEMO01', '10:34:08')
      await page.keyboard.press('Alt+ArrowLeft')
      await at(page, 'DEMO01', '10:34:07')
      await area(page, workspace)
      await page.keyboard.press('Shift+ArrowLeft')
      await at(page, 'DEMO01', '10:33:05')
      await expect(page.locator('.archive-flow')).not.toContainText(
        /v3.2|扣费后 4.2|总监决定|有效目标为 0/,
      )
    }
    await page.keyboard.press('Escape')
    await at(page, 'DEMO01', '17:20:00')
    await area(page, 'teams')
  } finally {
    await close()
  }
})

test('the first key on a newly visible replay frame uses that frame', async ({}, info) => {
  const { page, close } = await launch(info.outputPath('first-key'))
  try {
    await demo(page)
    await moment(page, '收盘后 17:20')
    await page.keyboard.press('Control+3')
    await area(page, 'experiments')
    await replay(page, '10:34:08')
    // Send the next input in the first DOM observation that exposes both the
    // clock and the new headline. This removes any polling delay in the driver.
    const receipt = await page.evaluate(
      () =>
        new Promise<string>(resolve => {
          const target = document.querySelector('.desktop')!
          const keyboard = (shift: boolean) => {
            const key = new KeyboardEvent('keydown', {
              key: 'ArrowLeft',
              bubbles: true,
              cancelable: true,
              altKey: !shift,
              shiftKey: shift,
            })
            target.dispatchEvent(key)
            return key.defaultPrevented
          }
          const timer = window.setTimeout(() => finish('timeout'), 6000)
          const monitor = new MutationObserver(() => {
            const label = document.querySelector('[data-testid="headline"]')?.getAttribute('aria-label')
            if (target.getAttribute('data-at') !== '10:34:07' || !label?.endsWith('10:34:07')) return
            monitor.disconnect()
            finish(keyboard(true) ? 'accepted' : 'ignored')
          })
          function finish(result: string) {
            monitor.disconnect()
            clearTimeout(timer)
            resolve(result)
          }
          monitor.observe(target, { attributes: true, childList: true, subtree: true })
          if (!keyboard(false)) finish('first input ignored')
        }),
    )
    expect(receipt).toBe('accepted')
    await at(page, 'DEMO01', '10:33:05')
    await area(page, 'experiments')
    await expect(page.locator('.archive-flow')).not.toContainText(/v3.2|扣费后 4.2/)
  } finally {
    await close()
  }
})

test('search restores selected, active and keyboard rows together and lists only visible records', async ({}, info) => {
  const { page, close } = await launch(info.outputPath('search'))
  try {
    await demo(page)
    await page.keyboard.press('Control+k')
    const field = page.getByRole('combobox')
    await field.fill('DEMO')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await at(page, 'DEMO03', '14:32:08')
    await button(page, '后退').click()
    const third = page.locator('#search-row-2')
    await expect(third).toBeFocused()
    await expect(third).toHaveAttribute('aria-selected', 'true')
    await expect(field).toHaveAttribute('aria-activedescendant', 'search-row-2')
    await page.keyboard.press('ArrowUp')
    await expect(page.locator('#search-row-1')).toBeFocused()
    await expect(field).toHaveAttribute('aria-activedescendant', 'search-row-1')
    await page.keyboard.press('Enter')
    await at(page, 'DEMO02', '14:32:08')
    await page.keyboard.press('Control+k')
    await field.fill('放量')
    await expect(page.locator('.search-results')).toContainText('澄远动力')
    await expect(page.locator('.search-results')).not.toContainText(/v3.2|过线|扣费后/)
    await field.fill('放量延续 v3.2')
    await expect(page.locator('.search-results')).toContainText('没有匹配结果')
    await page.keyboard.press('Escape')
    await moment(page, '收盘后 17:20')
    await at(page, 'DEMO02', '17:20:00')
    await page.keyboard.press('Control+k')
    await field.fill('放量')
    await expect(page.locator('#search-row-0')).toContainText('放量延续 v3.2')
    await screen(page, 'p14-search')
    await page.keyboard.press('Enter')
    await at(page, 'DEMO01', '17:20:00')
    await area(page, 'experiments')
    await expect(page.locator('#experiment-cost')).toBeFocused()
    await button(page, '后退').click()
    await expect(field).toHaveValue('放量')
    await expect(page.locator('#search-row-0')).toBeFocused()
    await page.keyboard.press('Escape')
    await at(page, 'DEMO02', '17:20:00')
  } finally {
    await close()
  }
})

test('costs link to the sealed result and trial assumptions cannot rewrite it', async ({}, info) => {
  const { page, close, app } = await launch(info.outputPath('result'))
  try {
    await demo(page)
    await moment(page, '收盘后 17:20')
    await at(page, 'DEMO01', '17:20:00')
    await page.keyboard.press('w')
    const why = page.getByTestId('why-panel')
    for (const text of ['5.6%', '佣金', '滑点', '印花税', '5.0%', '4.2%'])
      await expect(why).toContainText(text)
    await screen(page, 'p14-why')
    await page.locator('#why-experiment').click()
    await expect(page.locator('#experiment-cost')).toBeFocused()
    await expect(page.locator('.trial-curve')).toBeVisible()
    await fits(page)
    await screen(page, 'p14-experiment')
    await radio(page, '试算').click()
    await button(page, '试算打平点').click()
    await expect(page.locator('.cost-test [role=status]')).toContainText('打平')
    await page.getByLabel('假设总成本').focus()
    await page.keyboard.press('ArrowLeft')
    await expect(page.locator('.cost-test [role=status]')).toContainText('跑赢基准')
    await expect(page.locator('.trial-top')).toContainText('扣费后 4.2%')
    await radio(page, '样本').click()
    const summary = page.locator('.sample-selection')
    await page.locator('#trial-L081').click()
    await radio(page, '时间待核 2').click()
    await expect(summary).toContainText('L081')
    await expect(summary).toContainText('12-09')
    await expect(summary).toContainText('已隔离')
    const slider = page.getByRole('slider', { name: '在当前筛选内浏览样本' })
    await expect(slider).toHaveAttribute('aria-valuetext', /L081/)
    await slider.press('ArrowLeft')
    await expect(summary).toContainText('L080')
    await slider.press('ArrowLeft')
    await expect(summary).toContainText('L080')
    await slider.press('ArrowRight')
    await expect(page.locator('.sample-dot.picked')).toHaveAttribute('data-sample', 'L081')
    await resize(app, page, 1180, 757)
    await expect(page.locator('.inspector')).toHaveCount(0)
    await expect(page.locator('#trial-L081')).toHaveAttribute('aria-selected', 'true')
    await screen(page, 'p14-samples')
    await radio(page, '未看过 55').click()
    await expect(summary).toContainText('L001')
    const compare = page.locator('.sample-links summary')
    await compare.press('Enter')
    await expect(page.locator('.sample-entries')).toContainText('信号日收盘')
    await expect(page.locator('.sample-entries')).toContainText('下一交易日 09:30')
    await expect(page.locator('.sample-entries')).toContainText('+4.04%')
    await expect(page.locator('.sample-entries')).toContainText('+1.2%')
    await expect(page.getByText('入场价缺失', { exact: true })).toHaveCount(2)
    await page.locator('.sample-links section').scrollIntoViewIfNeeded()
    await screen(page, 'blind-entry')
    await button(page, '返回 L001').press('Enter')
    await expect(compare).toBeFocused()
    await expect(page.locator('#trial-L001')).toHaveAttribute('aria-selected', 'true')
    await page.getByLabel('查找样本').fill('L006')
    await compare.press('Enter')
    await expect(page.locator('.sample-links li[data-common=true]')).toHaveCount(8)
    await expect(page.locator('.sample-links')).toContainText('共重叠 4 天')
    await screen(page, 'blind-pair')
    await page.getByLabel('查找样本').fill('L007')
    await expect(summary).toContainText('并入 L006')
    await expect(page.locator('.sample-links section')).toBeHidden()
    await compare.press('Enter')
    await button(page, '返回 L007').click()
    await expect(compare).toBeFocused()
    await expect(page.locator('.sample-dot.picked')).toHaveAttribute('data-sample', 'L007')
    await expect(page.locator('.sample-list')).toHaveAttribute('aria-activedescendant', 'trial-L007')
    await page.getByLabel('查找样本').fill('NOT-HERE')
    await expect(
      page.locator('.sample-selection,.sample-dot.picked,.sample-row[aria-selected=true]'),
    ).toHaveCount(0)
    await button(page, '清除筛选').click()
    await expect(summary).toContainText('L001')
    await radio(page, '结果').click()
    await expect(page.locator('.trial-cost')).toContainText('4.2%')
    await replay(page, '15:19:59')
    await expect(page.locator('.archive-flow')).not.toContainText(/v3.2|策略未过线|4.2%|L081/)
    await page.keyboard.press('Alt+ArrowRight')
    await at(page, 'DEMO01', '15:20:00')
    await expect(page.locator('.trial-curve')).toBeVisible()
    await page.keyboard.press('Alt+ArrowLeft')
    await at(page, 'DEMO01', '15:19:59')
    await expect(page.locator('.trial-report')).toHaveCount(0)
  } finally {
    await close()
  }
})

test('cash and shares change once on the simulated fill, with a separate mandate decision', async ({}, info) => {
  const { page, close, app } = await launch(info.outputPath('account'))
  try {
    await demo(page)
    await moment(page, '收盘后 17:20')
    await at(page, 'DEMO01', '17:20:00')
    await page.keyboard.press('Control+4')
    await expect(page.locator('.account-ledger')).toContainText('1,034,280.00')
    await expect(page.locator('.target-path')).toContainText('1.5%')
    await expect(page.locator('.book-detail')).toContainText('有效目标为 0')
    await screen(page, 'p14-account')
    await replay(page, '14:08:59')
    await page.locator('#watch-DEMO03').click()
    await at(page, 'DEMO03', '14:08:59')
    await expect(page.locator('.account-ledger')).toContainText('161,017.00')
    await expect(page.locator('.book-detail')).toContainText('持有 1,200 股')
    await expect(page.locator('.book-detail')).not.toContainText('700 股')
    await page.keyboard.press('Alt+ArrowRight')
    await at(page, 'DEMO03', '14:09:00')
    await expect(page.locator('.account-ledger')).toContainText('139,177.00')
    await expect(page.locator('.book-detail')).toContainText('持有 1,900 股')
    await expect(page.locator('.book-detail')).toContainText('已成交 700 股')
    await expect(page.locator('.book-detail')).toContainText('限价 31.20 元')
    await screen(page, 'p14-partial')
    await resize(app, page, 426, 750)
    await fits(page)
    await screen(page, 'p14-account-narrow')
    await page.keyboard.press('Alt+ArrowLeft')
    await at(page, 'DEMO03', '14:08:59')
    await expect(page.locator('.book-detail')).not.toContainText('700 股')
  } finally {
    await close()
  }
})

test('individual empty states route to named examples, not a blank personal watchlist', async ({}, info) => {
  const { page, close } = await launch(info.outputPath('desks'))
  try {
    await expect(page.getByText('从第一只自选股开始')).toBeVisible()
    for (const [key, label] of [
      ['2', '还没有团队研究记录'],
      ['3', '还没有验证结果'],
      ['4', '还没有模拟委托'],
    ]) {
      await page.keyboard.press('Control+' + key)
      await expect(page.locator('.empty-desk')).toContainText(label)
    }
    await button(page, '查看部分成交示例').click()
    await at(page, 'DEMO03', '17:20:00')
    await area(page, 'accounts')
    await expect(page.locator('.book-detail')).toContainText('未成交 700 股')
  } finally {
    await close()
  }
})

test('large text preserves the narrow reading offset and leaves the selected sample in view', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('reading'))
  try {
    await demo(page)
    await moment(page, '收盘后 17:20')
    await at(page, 'DEMO01', '17:20:00')
    await page.keyboard.press('Control+,')
    await radio(page, '深色').click()
    await radio(page, '130%').click()
    await page.keyboard.press('Escape')
    await resize(app, page, 426, 720)
    for (const [key, name] of [
      ['2', 'teams'],
      ['4', 'accounts'],
      ['3', 'experiments'],
    ]) {
      await page.keyboard.press('Control+' + key)
      await area(page, name)
      if (name === 'experiments') await expect(page.locator('.trial-curve')).toBeVisible()
      await fits(page)
      await screen(page, 'p14-' + name + '-large')
    }
    await expect(page.locator('.trial-curve')).toBeVisible()
    const trigger = page.locator('#review-replay')
    const flow = page.locator('.archive-flow')
    await trigger.focus()
    const offset = await flow.evaluate(node => node.scrollTop)
    expect(offset).toBeGreaterThan(100)
    await page.keyboard.press('w')
    await expect(page.locator('.inspector.drawer')).toBeVisible()
    await page.locator('.info-scroll').evaluate(node => (node.scrollTop = node.scrollHeight))
    await fits(page)
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
    await expect.poll(() => flow.evaluate(node => node.scrollTop)).toBe(offset)
    await expect(trigger).toBeInViewport()
    await radio(page, '样本').click()
    await fits(page)
    await page.getByLabel('在当前筛选内浏览样本').press('End')
    await expect(page.locator('.sample-list')).toHaveAttribute('aria-activedescendant', 'trial-L086')
    await page.locator('.sample-list').scrollIntoViewIfNeeded()
    await expect(page.locator('#trial-L086')).toBeInViewport()
    await screen(page, 'p14-trial-large')
    const chart = page.getByLabel('在当前筛选内浏览样本')
    await chart.press('Home')
    const summary = page.locator('.sample-links summary')
    await summary.click()
    await fits(page)
    await button(page, '返回 L001').click()
    await expect(summary).toBeFocused()
    await page.getByLabel('查找样本').fill('L007')
    await summary.click()
    await fits(page)
    await button(page, '返回 L007').click()
    await expect(chart).toHaveAttribute('aria-valuetext', /L007/)
    await radio(page, '试算').click()
    await fits(page)
    await page.locator('.cost-test').scrollIntoViewIfNeeded()
    await screen(page, 'p14-cost-large')
  } finally {
    await close()
  }
})

test('switching desks uses the new width before the resize notification', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('workspace-resize'))
  try {
    // Register before the app so the test can hold just the notification while
    // Electron and CSS see the real window size. Normal delivery resumes below.
    await page.addInitScript(() => {
      window.addEventListener(
        'resize',
        event => {
          if (document.documentElement.hasAttribute('data-hold-window-event'))
            event.stopImmediatePropagation()
        },
        true,
      )
    })
    await page.reload()
    await demo(page)
    await moment(page, '收盘后 17:20')
    await at(page, 'DEMO01', '17:20:00')
    await page.keyboard.press('Control+,')
    await radio(page, '深色').click()
    await radio(page, '130%').click()
    await page.keyboard.press('Escape')
    await resize(app, page, 1260, 720)
    const desk = page.locator('.desktop')
    await expect(desk).toHaveAttribute('data-left', 'true')
    await expect(desk).toHaveAttribute('data-right', 'false')
    await expect(desk).toHaveClass(/\blarge\b/)
    const wideCenter = await page.locator('#main').evaluate(el => el.clientWidth)

    for (const [key, name, width, sidebar] of [
      ['2', 'teams', 426, false],
      ['4', 'accounts', 1260, true],
      ['3', 'experiments', 426, false],
    ] as const) {
      // The window manager can commit the size before Chromium dispatches resize.
      // Measure the first workspace commit, before releasing the delayed event.
      const capture = await desk.evaluateHandle((root, target) => {
        document.documentElement.setAttribute('data-hold-window-event', '')
        const snapshot = { width: 0, sidebar: '', center: 0, overflow: [] as boolean[] }
        const observer = new MutationObserver(() => {
          if (root.getAttribute('data-workspace') !== target) return
          observer.disconnect()
          snapshot.width = window.innerWidth
          snapshot.sidebar = root.getAttribute('data-left') ?? ''
          snapshot.center = root.querySelector('#main')?.clientWidth ?? 0
          snapshot.overflow = Array.from(
            root.querySelectorAll('#main,.archive-flow'),
            element => element.scrollWidth > element.clientWidth + 1,
          )
        })
        observer.observe(root, { attributes: true, attributeFilter: ['data-workspace'] })
        return {
          snapshot,
          release() {
            observer.disconnect()
            document.documentElement.removeAttribute('data-hold-window-event')
            window.dispatchEvent(new Event('resize'))
          },
        }
      }, name)
      try {
        await resize(app, page, width, 720)
        await page.keyboard.press('Control+' + key)
        await area(page, name)
        const first = await capture.evaluate(probe => probe.snapshot)
        expect(first).toEqual({
          width,
          sidebar: String(sidebar),
          center: sidebar ? wideCenter : width,
          overflow: [false, false],
        })
        await fits(page)
      } finally {
        await capture.evaluate(probe => probe.release())
        await capture.dispose()
      }
      await expect(desk).toHaveAttribute('data-left', String(sidebar))
      await fits(page)
    }
  } finally {
    await close()
  }
})

test('workspace sidebars change at the exact default and large-text widths', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('sidebar-widths'))
  try {
    await demo(page)
    await page.keyboard.press('Control+2')
    await area(page, 'teams')
    const desk = page.locator('.desktop')
    for (const [scale, left, right] of [
      ['100%', 760, 1240],
      ['130%', 1000, 1500],
    ] as const) {
      await page.keyboard.press('Control+,')
      await radio(page, scale).click()
      await page.keyboard.press('Escape')
      await resize(app, page, right, 720)
      await expect(desk).toHaveAttribute('data-left', 'true')
      await expect(desk).toHaveAttribute('data-right', 'true')
      const sidebar = scale === '100%' ? 264 : 326
      const inspector = scale === '100%' ? 312 : 436
      const held = await holdResize(app, page)
      try {
        for (const width of [right, right - 1, left, left - 1]) {
          await held.resize(width, 720)
          const room = width - (width >= left ? sidebar : 0) - (width >= right ? inspector : 0)
          expect(await desk.locator('#main').evaluate(n => n.clientWidth)).toBe(room)
        }
      } finally {
        await held.release()
      }
      for (const width of [right, right - 1, left, left - 1, left, right - 1, right]) {
        await resize(app, page, width, 720)
        await expect(desk).toHaveAttribute('data-left', String(width >= left))
        await expect(desk).toHaveAttribute('data-right', String(width >= right))
        await fits(page)
      }
    }
  } finally {
    await close()
  }
})
