import { expect, test, type Page } from '@playwright/test'
import { inspectMinuteWindows } from '../platform/minute-window-observe'
import { demo, launch, resize, screen } from './fixture'
import { intercept, requests } from './quote-fixture'

async function openArchive(page: Page) {
  await page.getByRole('button', { name: /查看真实行情/ }).click()
  const panel = page.getByRole('dialog', { name: '沪深真实行情' })
  const field = panel.getByLabel('沪深股票代码')
  await field.fill('600667')
  await field.press('Enter')
  await expect(panel.getByTestId('online-price')).toHaveText('26.25')
  await panel.getByRole('radio', { name: '盘后分时' }).click()
  const area = panel.getByRole('region', { name: '盘后分时', exact: true })
  const go = (name: string) => area.getByRole('button', { name, exact: true })
  await go('查询盘后分时').press('Enter')
  const cursor = area.getByRole('slider', { name: '查看分钟' })
  await expect(cursor).toHaveValue('240')
  await page.mouse.move(4, 4)
  const chart = area.locator('.minute-chart')
  const heading = chart.locator('summary').filter({ hasText: '区间核对' })
  const details = chart.getByRole('region', { name: '任意两点区间核对' })
  const endpoint = details.getByRole('combobox', { name: '区间终点分钟' })
  return { panel, field, area, go, cursor, chart, heading, details, endpoint }
}

test('盘后分时任意区间逐格独立复算，锁定后查看收盘极值和四档不会移动终点', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('interval'))
  try {
    await intercept(app, { archive: true })
    await resize(app, page, 1470, 1040)
    const { area, go, cursor, chart, heading, details, endpoint } = await openArchive(page)
    await expect(heading).toHaveCount(0)
    const calls = await requests(app)
    expect(await inspectMinuteWindows(area)).toEqual({
      ranges: 5,
      slots: 50,
      visible: 47,
      paired: 4,
      volumes: 2,
      lunch: 1,
      drops: 1,
      reversed: 2,
    })
    expect(await requests(app)).toEqual(calls)
    await cursor.fill('40')
    await go('固定起点').press('Enter')
    await expect(details).toBeHidden()
    await expect(chart.locator('.minute-interval select')).toHaveCount(0)
    await heading.press('Enter')
    await expect(endpoint).toBeVisible()
    await heading.press('Tab')
    await expect(endpoint).toBeFocused()
    await expect(details).toContainText('同一格')
    await expect(details).toContainText('无相邻分钟')
    await expect(heading).toContainText('末减首 0.00 元')
    // Read the displayed single-minute observations independently of the range code.
    const seen = []
    for (let slot = 40; slot <= 67; slot++) {
      await cursor.fill(String(slot))
      seen.push(
        await chart.evaluate((el, slot) => {
          const digits = (node?: Element | null) => Number(node?.textContent?.replace(/\D/g, ''))
          const cumulative = el.querySelectorAll('.minute-totals > div:first-child dd')
          return {
            slot,
            time: el.querySelector('.minute-read strong')!.textContent!,
            price: digits(el.querySelector('.minute-read b')),
            shares: digits(cumulative[0]),
            amount: digits(cumulative[1]),
          }
        }, slot),
      )
    }
    const first = seen[0],
      last = seen.at(-1)!
    const high = seen.reduce((a, b) => (b.price > a.price ? b : a))
    const low = seen.reduce((a, b) => (b.price < a.price ? b : a))
    const change = last.price - first.price
    const delta = (change < 0 ? '−' : change > 0 ? '+' : '') + (Math.abs(change) / 100).toFixed(2)
    await expect(heading).toContainText('10:10 至 10:37')
    await expect(heading).toContainText('末减首 ' + delta + ' 元')
    await expect(cursor).toHaveAttribute(
      'aria-valuetext',
      new RegExp('区间末减首 ' + delta.replace('+', '\\+')),
    )
    await expect(details).toContainText('可见收盘 28 / 28 格')
    await expect(details).toContainText('相邻增量 27 / 27 段')
    const totals = await details.locator('.minute-interval-volume b').allTextContents()
    expect(totals.map(t => Number(t.replace(/\D/g, '')))).toEqual([
      last.shares - first.shares,
      last.amount - first.amount,
    ])
    for (const [label, item] of [
      ['最高收盘', high],
      ['最低收盘', low],
    ] as const) {
      const card = details.locator('dl > div').filter({ hasText: label })
      await expect(card).toContainText(item.time)
      await expect(card).toContainText((item.price / 100).toFixed(2) + ' 元')
    }
    await chart.evaluate(el => el.scrollIntoView({ block: 'start' }))
    await screen(page, 'minute-range')
    await go('定位最低收盘 ' + low.time).press('Enter')
    await expect(endpoint).toHaveValue('67')
    await expect(cursor).toHaveValue(String(low.slot))
    await expect(heading).toContainText('终点已固定')
    await chart.locator('svg').hover({ position: { x: 36, y: 42 } })
    await expect(cursor).not.toHaveValue(String(low.slot))
    await expect(heading).toContainText('10:10 至 10:37')
    await page.mouse.move(4, 4)
    await go('回到终点').press('Enter')
    await expect(cursor).toHaveValue('67')
    await cursor.press('ArrowLeft')
    await expect(chart.locator('[data-minute-target]')).toHaveAttribute('data-minute-target', '67')
    await go('查看 10:40 的分钟').press('Enter')
    await expect(cursor).toHaveValue('70')
    await expect(heading).toContainText('10:10 至 10:37')
    await go('跟随光标').press('Enter')
    await expect(heading).toContainText('10:10 至 10:40')
    await expect(heading).toContainText('末减首 −0.48 元')
    await go('固定终点').press('Enter')
    await cursor.press('End')
    await expect(endpoint).toHaveValue('70')
    await heading.press('Enter')
    await expect(endpoint).toHaveCount(0)
    await expect(heading).toContainText('10:10 至 10:40')
    await heading.press('Enter')
    await expect(endpoint).toHaveValue('70')
    await go('改用当前分钟').press('Enter')
    await expect(endpoint).toHaveValue('')
    await expect(heading).toContainText('15:00 至 15:00')
    await go('清除起点').press('Enter')
    await expect(go('固定起点')).toBeFocused()
    await expect(
      chart.locator('.minute-interval, [data-minute-band], [data-minute-target]'),
    ).toHaveCount(0)
    await go('固定起点').press('Enter')
    await area.getByRole('combobox', { name: '分时交易日' }).selectOption({ index: 1 })
    await expect(heading).toHaveCount(0)
    expect(await requests(app)).toHaveLength(2)
  } finally {
    await close()
  }
})

test('盘后分时任意区间深色大字窄窗，倒选午休、缺格和累计回退不计量额', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('interval-small'))
  try {
    await intercept(app, { archive: true })
    await demo(page)
    await page.keyboard.press('Control+,')
    await page.getByRole('radio', { name: '深色' }).click()
    await page.getByRole('radio', { name: '130%' }).click()
    await page.keyboard.press('Escape')
    await resize(app, page, 426, 780)
    const { panel, field, go, cursor, chart, heading, details, endpoint } = await openArchive(page)
    const fits = async () => {
      for (const section of [panel.locator('.sheet-body'), details]) {
        expect(await section.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
      }
    }
    await go('午后').press('Enter')
    await go('固定起点').press('Enter')
    await cursor.press('ArrowLeft')
    await heading.press('Space')
    await expect(heading).toContainText('11:29 至 13:00')
    await expect(details).toContainText('倒序选取')
    await expect(details).toContainText('钟表相隔 91 分钟')
    await expect(details).toContainText('封存')
    await expect(details).toContainText('修补')
    await expect(details).toContainText('跨午休 · 区间量额未算')
    await expect(details).toContainText('无相邻分钟')
    await expect(chart.locator('[data-minute-band]')).toHaveCount(2)
    await expect(endpoint.locator('option')).toHaveCount(242)
    await expect(endpoint.locator('option[value="122"]')).toHaveText('13:02 · 缺格')
    await fits()
    await chart.locator('.minute-interval').evaluate(el => el.scrollIntoView({ block: 'start' }))
    await screen(page, 'minute-range-small')
    await endpoint.selectOption('122')
    await expect(cursor).toHaveValue('122')
    await expect(details).toContainText('可见收盘 2 / 3 格')
    await expect(details).toContainText('相邻增量 1 / 2 段')
    await expect(heading).toContainText('价差不可算')
    await go('改用当前分钟').press('Enter')
    await expect(details).toContainText('可见收盘 0 / 1 格')
    await expect(details.getByText('无可见收盘', { exact: true })).toHaveCount(2)
    await endpoint.selectOption('125')
    await expect(details).toContainText('缺 1 格 · 区间量额未算')
    await expect(heading).toContainText('价差不可算')
    await fits()
    await cursor.fill('176')
    await go('改用当前分钟').press('Enter')
    await endpoint.selectOption('181')
    await expect(details).toContainText('累计回退 1 次 · 区间量额未算')
    await expect(details).toContainText('相邻增量 4 / 5 段')
    await expect(heading).toContainText('末减首')
    await fits()
    await field.fill('000001')
    await expect(chart).toHaveCount(0)
    expect(await requests(app)).toHaveLength(2)
  } finally {
    await close()
  }
})
