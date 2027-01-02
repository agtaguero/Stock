import { expect, test } from '@playwright/test'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { at, demo, holdResize, launch, moment, resize, screen, smoke } from './fixture'

import { intercept, requests } from './quote-fixture'
import { inspectInterval } from '../platform/interval-observe'
import { inspectLongRatios } from '../platform/long-ratios'
import { inspectTable } from '../platform/table-observe'
import { inspectShift } from '../platform/shift-observe'
import { inspectSessionFactors } from '../platform/factors-observe'
import { inspectSnapshot } from '../platform/snapshot-observe'
import { inspectMinutes, inspectOffsets, selectArchivedDay } from '../platform/minute-observe'
import { inspectReferences, inspectPrecision } from '../platform/reference-observe'

test('盘口与提醒延迟只读本机文件，手记不补回执，换文件和折叠后清空', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('local-book'))
  try {
    await intercept(app)
    await resize(app, page, 1440, 900)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const heading = panel.locator('.quote-file > summary')
    await heading.press('Enter')
    const mode = panel.getByRole('radio', { name: '盘口与提醒延迟' })
    await panel.getByRole('radio', { name: '单份检查' }).press('ArrowLeft')
    await expect(mode).toBeChecked()
    const book = panel.getByRole('region', { name: '历史盘口与提醒延迟' })
    const sample = book.getByRole('button', { name: '试用 B 队样例' })
    const result = book.getByRole('region', { name: '盘口延迟核对结果' })
    const phone = book.getByLabel('手机送达', { exact: true })
    const seen = book.getByLabel('本人查看', { exact: true })
    const run = book.getByRole('button', { name: '核对等待时间' })
    await sample.click()
    await expect(result).toContainText('09:30:10 确认')
    await expect(result).toContainText('20.45')
    await expect(result).toContainText('计划已失效')
    const minute = result.locator('summary').filter({ hasText: '+1 分钟' })
    await minute.press('Enter')
    await expect(result).toContainText('文件第 5 行')
    await expect(result).toContainText('超出限价')
    await result.evaluate(el => el.scrollIntoView({ block: 'center' }))
    await screen(page, 'book-desk')
    await result.getByRole('radio', { name: '仅邮件' }).click()
    await expect(minute).toContainText('20.36')
    await expect(result).toContainText('09:30:40 确认')
    await result.getByRole('radio', { name: '仅邮件' }).press('ArrowRight')
    await expect(result.getByText('送达未证实', { exact: true })).toHaveCount(4)
    await seen.fill('09:31:10')
    await expect(result).toHaveCount(0)
    await phone.fill('09:29:30')
    await run.click()
    await expect(book.getByRole('alert')).toContainText('不能早于生效')
    await phone.fill('')
    await run.click()
    await expect(minute).toContainText('20.36')
    await expect(result.locator('summary').filter({ hasText: '本人查看' })).toContainText('20.45')
    await resize(app, page, 426, 680)
    await result.evaluate(el => el.scrollIntoView({ block: 'start' }))
    await screen(page, 'book-small')
    expect(
      await panel.locator('.sheet-body').evaluate(el => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1)
    const csv = await book.getByLabel('虚构盘口 CSV 模板').inputValue()
    const choose = (content: string) =>
      book.locator('input[type=file]').setInputFiles({
        name: 'PRIVATE.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(content),
      })
    await choose(csv.replaceAll('TEST19', '600000.SH').replaceAll('2026-03-27', '2025-03-27'))
    await expect(book).toContainText('自选盘口 · 600000.SH')
    await expect(phone).toHaveValue('')
    await expect(seen).toHaveValue('')
    await expect(result).toHaveCount(0)
    await book.getByRole('radio', { name: '卖出看买一' }).click()
    await book.getByLabel('生效时刻').fill('09:30:00')
    await book.getByLabel('失效时刻').fill('09:55:00')
    await book.getByLabel('限价（元）').fill('20.40')
    await run.click()
    await expect(result).toContainText('20.50')
    await expect(result.getByText('送达未证实', { exact: true })).toHaveCount(4)
    await choose('private,wrong,header\nPRIVATE_DETAIL')
    await expect(book.getByRole('alert')).toContainText('单日盘口模板')
    await expect(result).toHaveCount(0)
    await expect(book).not.toContainText('PRIVATE')
    await sample.click()
    await expect(result).toBeVisible()
    await book.getByRole('button', { name: '清除盘口与手记' }).click()
    await expect(book.getByRole('button', { name: '选择盘口文件' })).toBeFocused()
    await expect(phone).toHaveCount(0)
    await sample.click()
    await expect(result).toBeVisible()
    await mode.press('ArrowLeft')
    await expect(result).toHaveCount(0)
    await mode.click()
    await expect(phone).toHaveCount(0)
    await sample.click()
    await expect(result).toBeVisible()
    await heading.evaluate((el: HTMLElement) => {
      el.click()
      el.click()
    })
    await mode.click()
    await expect(result).toHaveCount(0)
    await expect(book.getByLabel('本人查看', { exact: true })).toHaveCount(0)
    await expect(panel.getByTestId('online-price')).toHaveCount(0)
    expect(await requests(app)).toEqual([])
  } finally {
    await close()
  }
})

test('B 队送达偏差按渠道逐秒检查，改输入、撤回证明和清空时失效', smoke, async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('receipt-intervals'))
  try {
    await intercept(app)
    await resize(app, page, 1366, 840)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    await panel.locator('.quote-file > summary').press('Enter')
    await panel.getByRole('radio', { name: '盘口与提醒延迟' }).click()
    const book = panel.getByRole('region', { name: '历史盘口与提醒延迟' })
    const result = book.getByRole('region', { name: '盘口延迟核对结果' })
    await book.getByRole('button', { name: '试用 B 队样例' }).click()
    const area = result.locator('.book-offset')
    const toggle = area.locator('summary')
    await expect(area).toHaveCount(0)
    const play = book.getByRole('button', { name: '试用迟到证明' })
    await play.click()
    await toggle.press('Enter')
    const phone = area.getByLabel('手机最大偏差', { exact: true })
    const email = area.getByLabel('邮件最大偏差', { exact: true })
    const bands = area.locator('.book-band')
    await expect(bands).toHaveCount(2)
    await expect(bands.first()).toContainText('09:35:09 至 09:35:10')
    await expect(bands.last()).toContainText('20.48 元')
    await area.evaluate(e => e.scrollIntoView({ block: 'center' }))
    await screen(page, 'delivery-desk')
    await phone.selectOption('0')
    await expect(bands).toHaveCount(1)
    await expect(area).toContainText('结果一致')
    await phone.selectOption('60')
    await email.selectOption('60')
    await expect(area).toContainText('手机、邮件、双路同刻')
    await result.getByRole('radio', { name: '仅手机' }).click()
    await expect(area).not.toContainText('双路同刻')
    await phone.selectOption('1')
    await email.selectOption('1')
    await result.getByRole('radio', { name: '两路合看' }).click()
    await area.getByRole('radio', { name: '15 分钟', exact: true }).click()
    await resize(app, page, 426, 700)
    await expect(bands.last()).toContainText('无合格报价')
    await area.evaluate(e => e.scrollIntoView({ block: 'center' }))
    await screen(page, 'delivery-compact')
    expect(
      await panel.locator('.sheet-body').evaluate(e => e.scrollWidth - e.clientWidth),
    ).toBeLessThanOrEqual(1)
    await result.getByRole('radio', { name: '无回执' }).click()
    await expect(area).toContainText('无有效回执')
    await expect(bands).toHaveCount(0)
    await book.getByLabel('观察时点', { exact: true }).fill('09:31:30')
    await expect(area).toHaveCount(0)
    await book.getByRole('button', { name: '核对等待时间' }).click()
    await toggle.press('Enter')
    await expect(area).toContainText('等待中')
    await expect(area).not.toContainText('20.36')
    const prove = book.getByRole('checkbox', { name: '区分送达与获证' })
    await prove.uncheck()
    await expect(area).toHaveCount(0)
    await play.click()
    await toggle.click()
    await expect(bands).toHaveCount(2)
    await panel.locator('.quote-file > summary').click()
    await expect(area).toHaveCount(0)
    expect(await requests(app)).toEqual([])
  } finally {
    await close()
  }
})

test('盘口与提醒延迟分开获取证明时刻，按档选择，切换后失效', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('proof-clock'))
  try {
    await intercept(app)
    await resize(app, page, 1366, 800)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    await panel.locator('.quote-file > summary').press('Enter')
    await panel.getByRole('radio', { name: '盘口与提醒延迟' }).click()
    const book = panel.getByRole('region', { name: '历史盘口与提醒延迟' })
    const result = book.getByRole('region', { name: '盘口延迟核对结果' })
    await book.getByRole('button', { name: '试用 B 队样例' }).click()
    const check = book.getByRole('checkbox', { name: '区分送达与获证' })
    const prove = book.getByRole('button', { name: '试用迟到证明' })
    const run = book.getByRole('button', { name: '核对等待时间' })
    await check.check()
    await expect(result).toHaveCount(0)
    await run.click()
    await expect(result.getByText('送达未证实', { exact: true })).toHaveCount(4)
    await prove.click()
    const minutes = (n: number) => result.locator('.book-grid').filter({ hasText: '+' + n + ' 分钟' })
    await expect(minutes(1)).toContainText('邮件')
    await expect(minutes(1)).toContainText('20.36')
    await expect(minutes(5)).toContainText('手机')
    await expect(result).not.toContainText('20.45')
    await result.evaluate(el => el.scrollIntoView({ block: 'center' }))
    await screen(page, 'proof-desktop')
    await result.getByRole('radio', { name: '仅手机' }).press('Space')
    await expect(minutes(1)).toContainText('09:32:00')
    await run.click()
    await expect(result.getByRole('radio', { name: '两路合看' })).toBeChecked()
    await expect(minutes(1)).toContainText('09:31:40')
    await resize(app, page, 426, 680)
    const cutoff = book.getByLabel('观察时点', { exact: true })
    await cutoff.fill('09:31:30')
    await expect(result).toHaveCount(0)
    await cutoff.press('Enter')
    await expect(result).toContainText('手机 · 未获证')
    await expect(result).not.toContainText('09:32:00')
    await expect(result).not.toContainText('20.36')
    await expect(minutes(1)).toContainText('等待中')
    await expect(minutes(30)).toContainText('等完将失效')
    await result.evaluate(el => el.scrollIntoView({ block: 'start' }))
    await screen(page, 'proof-narrow')
    expect(
      await panel.locator('.sheet-body').evaluate(el => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1)
    const proof = book.getByLabel('邮件获证', { exact: true })
    await proof.fill('09:30:39')
    await run.click()
    await expect(book.getByRole('alert')).toContainText('获证不能早于送达')
    await check.uncheck()
    await run.click()
    await expect(minutes(1)).toContainText('20.45')
    await check.check()
    await expect(cutoff).toHaveValue('')
    await expect(proof).toHaveValue('')
    await prove.click()
    const csv = await book.getByLabel('虚构盘口 CSV 模板').inputValue()
    await book
      .locator('input[type=file]')
      .setInputFiles({ name: 'private.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
    await expect(prove).toHaveCount(0)
    await expect(check).not.toBeChecked()
    await expect(result).toHaveCount(0)
    expect(await requests(app)).toEqual([])
  } finally {
    await close()
  }
})

test('手动查询市场涨跌不传个股，日期待核，收起不刷新，清除不影响原价', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('breadth'))
  try {
    await intercept(app)
    await resize(app, page, 1440, 900)
    const entry = page.getByRole('button', { name: /查看真实行情/ })
    await entry.click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const market = panel.getByRole('button', { name: '查询市场涨跌' })
    const region = panel.getByRole('region', { name: '市场涨跌分布' })
    const url = 'https://api.ashareapi.com/v1/changedist'
    await panel.getByLabel('沪深股票代码').fill('600000')
    expect(await requests(app)).toHaveLength(0)
    await market.press('Enter')
    await expect(region.locator('dd')).toHaveText(['2410', '240', '2350', '46', '16', '8'])
    await expect(region).toContainText('48.20%')
    await expect(region).toContainText('5000 家')
    await expect(region).toContainText('日期与时刻待核')
    await expect(region).toContainText('旧缓存 · 服务降级')
    await expect(region).not.toContainText('ignored market text')
    await expect(region).not.toContainText('99%')
    await panel.getByRole('button', { name: '收起市场涨跌' }).click()
    await expect(region).toHaveCount(0)
    await panel.getByRole('button', { name: '展开市场涨跌' }).click()
    expect(await requests(app)).toEqual([url])
    await region.locator('summary').click()
    await expect(region).toContainText('不发送个股代码')
    const fits = () =>
      region.evaluate(el => {
        const body = el.closest('.sheet-body')!
        return el.clientWidth >= body.clientWidth * 0.8 && el.scrollWidth <= el.clientWidth + 1
      })
    expect(await fits()).toBe(true)
    await screen(page, 'breadth-desk')
    await resize(app, page, 426, 680)
    await region.locator('summary').click()
    expect(await fits()).toBe(true)
    expect(
      await panel.locator('.sheet-body').evaluate(s => s.scrollWidth - s.clientWidth),
    ).toBeLessThanOrEqual(1)
    await screen(page, 'breadth-small')
    await panel.getByRole('button', { name: '查询行情' }).click()
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    await expect(region).toContainText('48.20%')
    await region.getByRole('button', { name: '刷新分布' }).click()
    await expect(region.getByRole('alert')).toContainText('保留上次结果')
    await expect(region).toContainText('48.20%')
    await region.getByRole('button', { name: '清除市场涨跌' }).click()
    await expect(region).toHaveCount(0)
    await expect(market).toBeFocused()
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    await market.press('Enter')
    await expect(region.locator('dd')).toHaveCount(6)
    await page.keyboard.press('Escape')
    await entry.click()
    await expect(region).toHaveCount(0)
    await expect(panel.getByLabel('沪深股票代码')).toHaveValue('')
    expect(await requests(app)).toEqual([
      url,
      'https://api.ashareapi.com/v1/quote?code=sh600000',
      url,
      url,
    ])
  } finally {
    await close()
  }
})

test('同日对比只用手动查过的报价，缺行断开，换区间不取数，关窗清除', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('session-compare'))
  try {
    await intercept(app)
    await resize(app, page, 1440, 900)
    const entry = page.getByRole('button', { name: /查看真实行情/ })
    await entry.click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const input = panel.getByLabel('沪深股票代码')
    const show = panel.getByRole('radio', { name: '同日对比' })
    const region = panel.getByRole('region', { name: '本次查询同日对比' })
    const picker = region.getByRole('combobox', { name: '另一只已查询股票' })
    const slide = region.getByRole('slider', { name: '同日对比日期' })
    const axisVisible = async () =>
      expect
        .poll(() =>
          region
            .locator('.session-axis span')
            .evaluateAll(
              nodes =>
                nodes.length === 3 &&
                nodes.every(
                  n =>
                    n.scrollWidth <= n.clientWidth + 1 &&
                    n.getBoundingClientRect().height < parseFloat(getComputedStyle(n).lineHeight) * 1.5,
                ),
            ),
        )
        .toBe(true)
    async function choose(code: string) {
      await input.fill(code)
      await input.press('Enter')
      await expect(panel.getByTestId('online-price')).toBeVisible()
      await show.click()
      await expect(region).toBeVisible()
    }
    await choose('600667')
    await expect(region).toContainText('请在本面板手动查询另一只股票')
    await region.getByRole('button', { name: '输入另一只代码' }).click()
    await expect(input).toBeFocused()
    expect(await requests(app)).toHaveLength(1)
    await choose('300017')
    await expect(region).toContainText('共同 29 日')
    await expect(region).toContainText('仅 300017.SZ 有 1 日')
    await expect(region.locator('.session-line.left polyline')).toHaveCount(1)
    await expect(region.locator('.session-line.right polyline')).toHaveCount(2)
    await expect(picker).toHaveValue('600667.SH')
    // Move the mouse away from the plot before scrolling so the slider keeps its position.
    await page.mouse.move(15, 10)
    await region.locator('.session-chart').scrollIntoViewIfNeeded()
    await slide.press('End')
    await expect(slide).toHaveAttribute('aria-valuetext', /2026-03-27.*300017.SZ.*600667.SH/)
    await slide.press('ArrowLeft')
    await expect(slide).toHaveAttribute('aria-valuetext', /2026-03-26.*600667.SH 缺行/)
    await expect(region).toContainText('当日缺行')
    await axisVisible()
    await screen(page, 'session-desk')
    await region.getByRole('radio', { name: '近 5 个共同日' }).click()
    await expect(slide).toHaveAttribute('max', '5')
    await expect(region).toContainText('6 个开市日中有 5 个共同日')
    await slide.press('Home')
    await expect(slide).toHaveAttribute('aria-valuetext', /0.00%.*0.00%/)
    expect(await requests(app)).toHaveLength(2)
    await choose('600000')
    await expect(region).toContainText('旧缓存')
    await expect(region).toContainText('服务降级')
    await expect(picker.locator('option')).toHaveCount(2)
    await picker.selectOption('600667.SH')
    await expect(region).toContainText('共同 29 日')
    await picker.selectOption('300017.SZ')
    await expect(region).toContainText('共同 30 日')
    await resize(app, page, 426, 680)
    await region.locator('.session-chart').scrollIntoViewIfNeeded()
    await slide.press('Home')
    await slide.press('ArrowRight')
    await axisVisible()
    await screen(page, 'session-small')
    expect(
      await panel.locator('.sheet-body').evaluate(s => s.scrollWidth - s.clientWidth),
    ).toBeLessThanOrEqual(1)
    await panel.getByRole('button', { name: '刷新行情' }).click()
    await expect(panel.getByRole('alert')).toContainText('保留上次查询结果')
    await expect(slide).toHaveValue('1')
    expect(await requests(app)).toEqual(
      ['sh600667', 'sz300017', 'sh600000', 'sh600000'].map(
        code => 'https://api.ashareapi.com/v1/quote?code=' + code,
      ),
    )
    await page.keyboard.press('Escape')
    await entry.click()
    await expect(panel.locator('.online-recent')).toHaveCount(0)
    await expect(show).toHaveCount(0)
    expect(await requests(app)).toHaveLength(4)
  } finally {
    await close()
  }
})

test('本机对照直接核对文件前收、四价和停牌，清空后不补价', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('daily-proof'))
  try {
    await intercept(app)
    await resize(app, page, 1440, 1000)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const field = panel.getByLabel('沪深股票代码')
    await field.fill('600667')
    await field.press('Enter')
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    const local = panel.getByRole('radio', { name: '本机对照' })
    await local.click()
    const area = panel.getByRole('region', { name: '直接核对前收和状态' })
    const input = area.getByLabel('核对前收和状态的日线 CSV')
    const src = await readFile('tests/e2e/status-example.csv', 'utf8')
    const choose = (text: string) =>
      input.setInputFiles({ name: 'PRIVATE.csv', mimeType: 'text/csv', buffer: Buffer.from(text) })
    const result = area.getByRole('region', { name: '前收和交易状态结果' })
    const rows = result.locator('tbody tr')
    await choose(src)
    await expect(rows).toHaveCount(5)
    await expect(result).toContainText('前收有差 1 / 2')
    await expect(result).toContainText('四价不同 1 / 3')
    await expect(result).toContainText('停牌冲突 1')
    await expect(rows.first()).toContainText('−0.20')
    await expect(rows.first()).toContainText('+0.38%')
    await expect(rows.nth(1)).toContainText('仅文件')
    await expect(rows.nth(2)).toContainText('24.9801')
    await expect(rows.nth(3)).toContainText('停牌与量价冲突')
    await expect(area).not.toContainText('PRIVATE')
    await area.evaluate(el => el.scrollIntoView({ block: 'start' }))
    await screen(page, 'daily-proof-desk')
    const all = area.getByLabel('包括文件缺行日')
    const review = area.getByLabel('只看文件中的异常和待核项')
    await all.check()
    await expect(rows).toHaveCount(30)
    await review.check()
    await expect(all).toBeDisabled()
    await expect(rows).toHaveCount(5)
    await review.uncheck()
    await result.locator('summary').click()
    await expect(result.locator('code')).toHaveText(createHash('sha256').update(src).digest('hex'))
    await resize(app, page, 426, 680)
    await result.evaluate(el => el.scrollIntoView({ block: 'start' }))
    await screen(page, 'daily-proof-small')
    for (const el of [panel.locator('.sheet-body'), result.locator('.online-table')])
      expect(await el.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
    await choose(src.replace('sh.600667', 'sh.600668'))
    await expect(area.getByRole('alert')).toContainText('第 2 行')
    await expect(area.getByRole('alert')).not.toContainText('600668')
    await expect(result).toHaveCount(0)
    await choose(src.replace('26.1500', '26.35'))
    await expect(result).toContainText('前收有差 0 / 2')
    await review.check()
    await expect(rows).toHaveCount(4)
    await area.getByRole('button', { name: '清除日线表' }).click()
    await expect(result).toHaveCount(0)
    await expect(area.getByRole('button', { name: '选择日线表' })).toBeFocused()
    await choose(src)
    await expect(rows).toHaveCount(5)
    await panel.getByRole('radio', { name: '明细', exact: true }).click()
    await local.click()
    await expect(area).toBeVisible()
    await expect(result).toHaveCount(0)
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    expect(await requests(app)).toEqual(['https://api.ashareapi.com/v1/quote?code=sh600667'])
    expect(await page.evaluate(() => window.guanchao.dailyEditions())).toEqual([])
  } finally {
    await close()
  }
})

test('本机对照只取已保存版本，前复权因子仅在当前视图使用', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('quote-with-archive'))
  try {
    await intercept(app)
    const ids = await page.evaluate(async () => {
      const client = window.guanchao
      const columns = 'date,code,open,high,low,close,preclose,volume,adjustflag,tradestatus\n'
      const row = (d: number, price: string, pre: string) =>
        '2026-03-' + d + ',sh.600667,26,29,23,' + price + ',' + pre + ',100,3,1\n'
      const result = []
      for (const csv of [
        row(25, '24.30', '') + row(27, '26.22', '25.12'),
        row(26, '25.03', '24.30') + row(27, '26.25', '25.15'),
      ]) {
        const preview = await client.dailyPreview(new TextEncoder().encode(columns + csv))
        if (!preview.ticket) throw Error('missing preview')
        const edition = await client.dailyCommit({
          ticket: preview.ticket,
          fileSha: preview.summary.fileSha,
        })
        result.push(edition.id)
      }
      return result
    })
    expect(ids).toEqual([1, 2])
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const field = panel.getByLabel('沪深股票代码')
    await field.fill('600667')
    await field.press('Enter')
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    const local = panel.getByRole('radio', { name: '本机对照' })
    const file = panel.getByLabel('前复权因子 CSV')
    const input = (raw: string) => ({
      name: 'DO_NOT_SHOW.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(raw),
    })
    const header = 'code,dividOperateDate,foreAdjustFactor\n'
    const data = header + 'sh.600667,2026-03-26,1\nsh.600667,2026-03-24,0.987654\n'
    const result = panel.getByRole('region', { name: '本机与在线日线结果' })
    const records = result.locator('tbody tr')
    const factor = panel.getByRole('region', { name: '用文件因子复算' })
    const values = factor.locator('tbody tr')
    await local.click()
    await expect(panel.getByRole('combobox', { name: '选择本机版本' })).toHaveCount(0)
    await panel.getByRole('button', { name: '读取本机版本' }).click()
    const versions = panel.getByRole('combobox', { name: '选择本机版本' })
    await expect(versions).toHaveValue('2')
    const audit = panel.getByRole('button', { name: '逐日核对' })
    await audit.click()
    await expect(result).toContainText('收盘一致 1')
    await expect(result).toContainText('收盘不同 1')
    await expect(result).toContainText('仅单侧 28')
    await expect(records.first()).toContainText('与上日不同')
    await expect(records.first()).toContainText('标注有交易')
    await expect(records.nth(1)).toContainText('仅本机')
    await expect(records.nth(2)).toContainText('缺前收')
    await expect(records.nth(2).locator('td').last()).toHaveText('#1')
    await expect(records).toHaveCount(30)
    await panel.getByLabel('只看收盘差异与缺项').check()
    await expect(records).toHaveCount(29)
    await panel.getByLabel('只看收盘差异与缺项').uncheck()
    await result.locator('.online-table').scrollIntoViewIfNeeded()
    await screen(page, 'archive-days')
    await versions.selectOption('1')
    await expect(result).toHaveCount(0)
    await audit.click()
    await expect(result).toContainText('收盘一致 0')
    await expect(result).toContainText('双方缺行 1')
    await expect(records.first()).toContainText('26.22')
    await expect(records.first()).toContainText('缺对照日')
    await expect(records.nth(1)).toContainText('双方缺行')
    await expect(records.first()).not.toContainText('25.15')
    await file.setInputFiles(input(data))
    await expect(factor).toContainText('未查询在线前复权')
    await expect(values.first()).toContainText('缺对照')
    await expect(factor).not.toContainText('DO_NOT_SHOW')
    const raw = 'https://api.ashareapi.com/v1/quote?code=sh600667'
    expect(await requests(app)).toEqual([raw])
    await panel.getByRole('radio', { name: '复权核对' }).click()
    await panel.getByRole('button', { name: '查询前复权日线' }).click()
    await expect(panel.locator('.basis-totals')).toContainText('四价有差异 1')
    await local.click()
    await expect(values).toHaveCount(0)
    await expect(versions).toHaveCount(0)
    await file.setInputFiles(input(data))
    await expect(values).toHaveCount(29)
    await expect(factor).toContainText('已复算 3 日')
    await expect(factor).toContainText('可对照 2 日')
    await expect(values.first()).toContainText('有差异')
    await expect(values.first()).toContainText('26.249999')
    await expect(values.nth(1)).toContainText('缺对照')
    await expect(values.nth(3)).toContainText('缺因子')
    await expect(factor.locator('code').last()).toHaveText(/^[0-9a-f]{64}$/)
    await factor.locator('.online-table').scrollIntoViewIfNeeded()
    await screen(page, 'archive-factors')
    await resize(app, page, 426, 680)
    await factor.locator('.online-table').scrollIntoViewIfNeeded()
    await screen(page, 'archive-small')
    expect(
      await panel.locator('.sheet-body').evaluate(el => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1)
    await file.setInputFiles(input(data.replace('600667', '600668')))
    await expect(factor.getByRole('alert')).toContainText('同一只股票')
    await expect(factor.getByRole('alert')).not.toContainText('600668')
    await expect(values).toHaveCount(0)
    await file.setInputFiles(input(data))
    await expect(values).toHaveCount(29)
    await factor.getByRole('button', { name: '清除因子' }).click()
    await expect(values).toHaveCount(0)
    await file.setInputFiles(input(data))
    await expect(values).toHaveCount(29)
    await field.fill('600668')
    await expect(factor).toHaveCount(0)
    await field.fill('600667')
    await local.click()
    await expect(values).toHaveCount(0)
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    expect(await requests(app)).toEqual([
      raw,
      'https://api.ashareapi.com/v1/kline?code=sh600667&period=day&count=30',
    ])
    expect(
      await page.evaluate(async () => (await window.guanchao.dailyEditions()).map(e => e.id)),
    ).toEqual([2, 1])
  } finally {
    await close()
  }
})

test('日线互核量额按共同日期显示，原数和换算分开，操作不重查', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('day-activity'))
  try {
    await intercept(app)
    await resize(app, page, 1440, 960)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const field = panel.getByLabel('沪深股票代码')
    await field.fill('600667')
    await field.press('Enter')
    await panel.getByRole('radio', { name: '日线互核' }).click()
    const sheet = panel.getByRole('region', { name: '跨服务历史日线互核' })
    const toggle = sheet.locator('.activity-check summary')
    const data = sheet.getByRole('region', { name: '历史成交量额复核' })
    await expect(toggle).toHaveCount(0)
    await sheet.getByRole('button', { name: '查询TickFlow日线' }).click()
    await toggle.press('Enter')
    const date = data.getByLabel('量额核对日期')
    const chooser = data.getByLabel('筛选量额日')
    const selected = data.locator('.activity-date')
    await expect(date.locator('option')).toHaveCount(28)
    await expect(date).toHaveValue('2026-03-27')
    await expect(selected).toContainText('四价有差异')
    await expect(selected).toContainText('−18')
    await expect(selected).toContainText('相对差小于百万分之一')
    await expect(data.locator('.activity-stats b')).toHaveText(['25', '1', '25'])
    await expect(data).toContainText('TickFlow 量额单位待核')
    const center = () => toggle.evaluate(el => el.scrollIntoView({ block: 'start' }))
    await center()
    await screen(page, 'activity-wide')
    await data.getByRole('button', { name: '较早一日' }).press('Enter')
    await expect(date).toHaveValue('2026-03-24')
    await expect(selected).toContainText('金额原数相同')
    await data.getByRole('button', { name: '较晚一日' }).click()
    await chooser.selectOption('diff')
    await expect(date.locator('option')).toHaveCount(2)
    await data.getByRole('button', { name: '较早一日' }).click()
    await expect(selected).toContainText('手数 × 100 后数值相同')
    await chooser.selectOption('empty')
    await expect(date.locator('option')).toHaveCount(2)
    await expect(selected).toContainText('含零，未比较')
    await data.getByRole('button', { name: '较早一日' }).click()
    await expect(selected).toContainText('缺项或精度不足')
    await expect(data.getByRole('button', { name: '较早一日' })).toBeDisabled()
    await chooser.selectOption('bounds')
    await expect(selected).toContainText('超出当日高低价')
    await toggle.evaluate((el: HTMLElement) => {
      el.click()
      el.click()
    })
    await expect(date).toHaveValue('2026-03-27')
    await expect(chooser).toHaveValue('all')
    await resize(app, page, 426, 840)
    await center()
    await screen(page, 'activity-mini')
    for (const el of [panel.locator('.sheet-body'), data, selected]) {
      expect(await el.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
    }
    await field.fill('300750')
    await expect(data).toHaveCount(0)
    await expect(toggle).toHaveCount(0)
    expect(await requests(app)).toEqual([
      'https://api.ashareapi.com/v1/quote?code=sh600667',
      'https://free-api.tickflow.org/v1/klines?symbol=600667.SH&period=1d&count=30&adjust=none',
    ])
  } finally {
    await close()
  }
})

test('日线来源连接故障分阶段提示，保留上次核对且仅由用户恢复查询', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('connection'))
  try {
    await app.evaluate(({ session }) => {
      const calls: string[] = []
      Object.assign(globalThis, { quoteCalls: calls })
      const quotes = session.fromPartition('guanchao-quotes', { cache: false })
      quotes.fetch = async req => {
        calls.push(String(req))
        const date = '2026-03-27'
        if (calls.length === 1)
          return Response.json({
            ok: true,
            endpoint: 'quote',
            data: [{ date, open: 10, last: 10, high: 11, low: 9, volume: 35 }],
          })
        if (calls.length === 3)
          throw Object.assign(Error('net::ERR_NAME_NOT_RESOLVED'), { cause: 'PRIVATE' })
        if (calls.length === 4)
          return new Response(
            new ReadableStream({
              start(c) {
                c.enqueue(new TextEncoder().encode('PRIVATE'))
              },
              pull(c) {
                c.error(Error('PRIVATE'))
              },
            }),
          )
        return Response.json({
          data: {
            timestamp: [Date.parse(date + 'T00:00:00+08:00')],
            open: [10],
            high: [11],
            low: [9],
            close: [10],
            volume: [35],
            amount: [35000],
          },
        })
      }
    })
    await resize(app, page, 1440, 900)
    const storage = () => page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
    const before = await storage()
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const sheet = page.getByRole('dialog', { name: '沪深真实行情' })
    const field = sheet.getByLabel('沪深股票代码')
    await field.fill('600667')
    await field.press('Enter')
    await sheet.getByRole('radio', { name: '日线互核' }).click()
    const region = sheet.getByRole('region', { name: '跨服务历史日线互核' })
    await region.getByRole('button', { name: '查询TickFlow日线' }).click()
    await expect(region.locator('.basis-totals b')).toHaveText(['1', '1', '0', '0'])
    const again = region.getByRole('button', { name: '刷新TickFlow日线' })
    await again.click()
    const alert = region.getByRole('alert')
    await expect(alert).toContainText('TickFlow · 未能解析服务地址')
    await expect(alert).toContainText('仍显示上次核对')
    await expect(sheet).not.toContainText('PRIVATE')
    await region.evaluate(n => n.scrollIntoView({ block: 'center' }))
    await screen(page, 'connection-wide')
    expect(await requests(app)).toHaveLength(3)
    await resize(app, page, 426, 704)
    await again.press('Enter')
    await expect(alert).toContainText('读取正文时中断')
    await expect(sheet.getByTestId('online-price')).toHaveText('10.00')
    await expect(sheet).not.toContainText('PRIVATE')
    await alert.evaluate(n => n.scrollIntoView({ block: 'center' }))
    expect(await region.evaluate(n => n.scrollWidth - n.clientWidth)).toBeLessThanOrEqual(1)
    await screen(page, 'connection-narrow')
    expect(await requests(app)).toHaveLength(4)
    await again.click()
    await expect(alert).toHaveCount(0)
    await expect(region.locator('.basis-totals b')).toHaveText(['1', '1', '0', '0'])
    await page.keyboard.press('Escape')
    const list = await requests(app)
    expect(list).toHaveLength(5)
    expect(list.slice(1)).toEqual(
      Array(4).fill(
        'https://free-api.tickflow.org/v1/klines?symbol=600667.SH&period=1d&count=30&adjust=none',
      ),
    )
    expect(await storage()).toBe(before)
  } finally {
    await close()
  }
})

test('日线互核只在另行手查后访问 TickFlow，区别同源复权、不改原价与本机记录', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('daycheck'))
  try {
    await intercept(app)
    await resize(app, page, 1440, 900)
    const entry = page.getByRole('button', { name: /查看真实行情/ })
    await entry.click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const field = panel.getByLabel('沪深股票代码')
    const open = panel.getByRole('radio', { name: '日线互核' })
    const check = panel.getByRole('region', { name: '跨服务历史日线互核' })
    const raw = 'https://api.ashareapi.com/v1/quote?code=sh600667'
    const peer =
      'https://free-api.tickflow.org/v1/klines?symbol=600667.SH&period=1d&count=30&adjust=none'
    const storage = () =>
      page.evaluate(() => [JSON.stringify(localStorage), JSON.stringify(sessionStorage)])
    const before = await storage()
    await field.fill('600667')
    await field.press('Enter')
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    await panel.getByRole('radio', { name: '同日对比' }).press('ArrowRight')
    await expect(open).toBeFocused()
    await expect(check).toContainText('600667.SH')
    await expect(check).toContainText('free-api.tickflow.org')
    expect(await requests(app)).toEqual([raw])
    await check.getByRole('button', { name: '查询TickFlow日线' }).press('Enter')
    await expect(check.locator('.basis-totals b')).toHaveText(['28', '27', '1', '2'])
    const rows = check.locator('tbody tr')
    await expect(rows).toHaveCount(30)
    await expect(rows.first()).toContainText('+0.01')
    await expect(rows.nth(1)).toContainText('仅TickFlow')
    await expect(rows.nth(2)).toContainText('仅A股数据 API')
    await expect(check).toContainText('未回显代码')
    await check.getByLabel('只看差异和单侧').check()
    await expect(rows).toHaveCount(3)
    await check.scrollIntoViewIfNeeded()
    await screen(page, 'daycheck-desk')
    await panel.getByRole('radio', { name: '复权核对' }).click()
    await expect(panel.locator('.basis-check tbody')).toHaveCount(0)
    await open.click()
    await expect(rows).toHaveCount(30)
    await check.getByRole('radio', { name: '开盘' }).click()
    await expect(rows.first().locator('td').nth(2)).toHaveText('0.00')
    await expect(rows.first().locator('td').last()).toHaveText('收')
    await resize(app, page, 426, 680)
    await check.getByLabel('只看差异和单侧').check()
    await check.locator('.online-table').scrollIntoViewIfNeeded()
    await expect(check.getByRole('columnheader')).toHaveCount(5)
    await expect(check.getByRole('rowheader')).toHaveCount(3)
    await expect(rows.first().getByRole('cell')).toHaveCount(4)
    expect(
      await check.locator('.online-table').evaluate(el => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1)
    expect(
      await panel.locator('.sheet-body').evaluate(el => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1)
    await screen(page, 'daycheck-small')
    await check.getByRole('button', { name: '刷新TickFlow日线' }).click()
    await expect(check.getByRole('alert')).toContainText('仍显示上次核对')
    await expect(rows).toHaveCount(3)
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    await field.fill('300750')
    await field.fill('600667')
    await open.click()
    await expect(check.locator('tbody')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await entry.click()
    await expect(open).toHaveCount(0)
    expect(await storage()).toEqual(before)
    expect(await requests(app)).toEqual([raw, peer, peer])
  } finally {
    await close()
  }
})

test('forward adjustment is a separate, explicit same-symbol check and never replaces the original', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('basis'))
  try {
    await intercept(app)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const field = panel.getByLabel('沪深股票代码')
    await field.fill('600667')
    await field.press('Enter')
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    const open = panel.getByRole('radio', { name: '复权核对' })
    await panel.getByRole('radio', { name: '明细' }).press('ArrowRight')
    await expect(open).toBeFocused()
    const region = panel.getByRole('region', { name: '原价与前复权日线核对' })
    await expect(region).toContainText('只取最多 30 条日线')
    const raw = 'https://api.ashareapi.com/v1/quote?code=sh600667'
    const adjusted = 'https://api.ashareapi.com/v1/kline?code=sh600667&period=day&count=30'
    expect(await requests(app)).toEqual([raw])
    await region.getByRole('button', { name: '查询前复权日线' }).press('Enter')
    await expect(region.locator('.basis-totals')).toContainText('共同日期 28')
    await expect(region.locator('.basis-totals')).toContainText('四价一致 27')
    await expect(region.locator('.basis-totals')).toContainText('四价有差异 1')
    await expect(region.locator('.basis-totals')).toContainText('仅单侧 2')
    await expect(region).toContainText('前复权返回旧缓存')
    await expect(region).toContainText('前复权服务已降级')
    await expect(region).toContainText('未回显代码')
    const rows = region.locator('tbody tr')
    await expect(rows).toHaveCount(30)
    await expect(rows.first()).toContainText('−0.000001')
    await expect(rows.nth(1)).toContainText('仅前复权')
    await expect(rows.nth(2)).toContainText('仅原价')
    await region.getByLabel('只看差异和单侧').check()
    await expect(rows).toHaveCount(3)
    await screen(page, 'basis-day')
    await region.getByRole('radio', { name: '开盘' }).click()
    await expect(rows.first().locator('td').nth(2)).toHaveText('0.00')
    await expect(rows.first().locator('td').last()).toHaveText('收')
    await resize(app, page, 426, 580)
    await expect(region.getByRole('button', { name: '刷新前复权日线' })).toBeVisible()
    expect(
      await panel.locator('.sheet-body').evaluate(el => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1)
    await region.locator('.online-table').scrollIntoViewIfNeeded()
    await expect(rows.first()).toBeInViewport()
    await region.getByRole('radio', { name: '收盘' }).click()
    await expect(rows.first().getByRole('cell').nth(2)).toHaveText('−0.000001')
    await region.locator('.online-table').scrollIntoViewIfNeeded()
    expect(
      await region.locator('.online-table').evaluate(el => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1)
    await screen(page, 'basis-narrow')
    await region.getByRole('button', { name: '刷新前复权日线' }).click()
    await expect(region.getByRole('alert')).toContainText('仍显示上次核对')
    await expect(rows).toHaveCount(3)
    await panel.getByRole('radio', { name: '明细' }).click()
    await expect(panel.locator('tbody tr').first().locator('td').nth(3)).toHaveText('26.25')
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    await field.fill('300750')
    await expect(panel.getByTestId('online-price')).toHaveCount(0)
    await field.fill('600667')
    await open.click()
    await expect(region.getByRole('button', { name: '查询前复权日线' })).toBeVisible()
    await expect(region.locator('tbody')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    expect(await requests(app)).toEqual([raw, adjusted, adjusted])
  } finally {
    await close()
  }
})

test('日线光标逐格读数，刷新缩至一条和换股后重新绘制且不自动查询', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('daily-cursor'))
  try {
    await app.evaluate(({ session }) => {
      const quotes = session.fromPartition('guanchao-quotes', { cache: false })
      const calls: string[] = []
      Object.assign(globalThis, { quoteCalls: calls })
      quotes.fetch = async request => {
        calls.push(String(request))
        const older = calls.length === 1
        const price = older ? 26 : calls.length === 2 ? 30 : 17
        const data = Array.from({ length: older ? 5 : 1 }, (_, i) => ({
          date: '2026-03-' + (27 - i),
          open: price - i,
          high: price - i + 0.6,
          low: price - i - 0.3,
          last: price - i + 0.15,
          volume: older ? 200 - i : null,
        }))
        return Response.json({ ok: true, endpoint: 'quote', data })
      }
    })
    await resize(app, page, 1440, 900)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const code = panel.getByLabel('沪深股票代码')
    await code.fill('600666')
    await code.press('Enter')
    const plot = panel.getByRole('slider', { name: '按左右键查看各交易日' })
    const date = panel.locator('figcaption strong')
    await expect(plot.locator('g')).toHaveCount(5)
    await plot.scrollIntoViewIfNeeded()
    await page.mouse.move(2, 2)
    await plot.press('Home')
    await plot.press('ArrowLeft')
    await expect(plot).toHaveAttribute('aria-valuenow', '1')
    await expect(plot).toHaveAttribute('aria-valuetext', /2026-03-23.*22\.15.*196 手/)
    await plot.press('End')
    await plot.press('ArrowRight')
    await expect(date).toHaveText('2026-03-27')
    const bounds = await plot.boundingBox()
    if (!bounds) throw Error('Missing daily chart')
    await page.mouse.move(bounds.x + bounds.width * 0.3, bounds.y + 20)
    await expect(date).toHaveText('2026-03-24')
    await page.mouse.move(2, 2)
    await expect(date).toHaveText('2026-03-27')
    await plot.press('Home')
    await panel.getByRole('button', { name: '刷新行情' }).click()
    await expect(plot.locator('g')).toHaveCount(1)
    await expect(plot.locator('g rect')).toHaveCount(1)
    await expect(plot).toHaveAttribute('aria-valuetext', /2026-03-27.*30\.15.*— 手/)
    await plot.press('ArrowLeft')
    await expect(plot).toHaveAttribute('aria-valuenow', '1')
    await expect(plot).toHaveAttribute('aria-valuemax', '1')
    await expect(panel.locator('.online-dates span')).toHaveCount(1)
    await code.fill('300017')
    await expect(plot).toHaveCount(0)
    await code.press('Enter')
    await expect(plot).toHaveAttribute('aria-valuetext', /2026-03-27.*17\.15.*— 手/)
    await expect(plot.locator('.online-axis')).not.toContainText('30.')
    expect((await requests(app)).map(url => new URL(url).searchParams.get('code'))).toEqual([
      'sh600666',
      'sh600666',
      'sz300017',
    ])
  } finally {
    await close()
  }
})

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
    await expect(panel).toContainText('该日返回价')
    await expect(panel).toContainText('31,605,000')
    await expect(panel).toContainText('12,000')
    await expect(panel.locator('.online-delta')).toHaveCount(1)
    const source = panel.locator('.online-evidence')
    await expect(source.locator('summary')).toContainText('昨收基准与交易状态待核')
    await source.locator('summary').press('Enter')
    await expect(source.locator('dl')).toBeVisible()
    await expect(source).toContainText('响应未回显代码')
    await expect(source).toContainText('未独立核验公司行为')
    await expect(source).toContainText('仅供个人查阅')
    await expect(source).toContainText('本机校验完毕')
    await expect(source).toContainText('今日安排')
    await expect(source).toContainText('下一计划开市日')
    await expect(source).toContainText('无法计算成交到达延迟')
    await screen(page, 'quotes-evidence')
    await source.locator('summary').press('Enter')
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

test('absent daily row keeps its gap, withholds the price comparison and stays offline while inspecting', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('quote-gap'))
  try {
    await intercept(app)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const code = panel.getByLabel('沪深股票代码')
    await code.fill('sh600667')
    await code.press('Enter')
    await expect(panel).toContainText('1 个交易日未返回')
    await expect(panel).toContainText('记录连续性待核，未比较')
    await expect(panel.locator('.online-delta')).toHaveCount(0)
    await panel.locator('.online-evidence summary').click()
    const source = panel.locator('.online-evidence')
    await expect(source).toContainText('2026-03-25')
    await expect(source).toContainText('2026-03-26')
    await expect(source).toContainText('不能从成交量或缺行推断停复牌')
    await panel.getByRole('radio', { name: '明细' }).click()
    await expect(panel.locator('tbody tr')).toHaveCount(29)
    expect(await requests(app)).toEqual(['https://api.ashareapi.com/v1/quote?code=sh600667'])
  } finally {
    await close()
  }
})

test('先查行情再等个人资料加载，窗口就绪不会清空输入或重复查询', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('early-quotes'))
  try {
    const welcome = page.getByText('从第一只自选股开始', { exact: true })
    await expect(welcome).toBeVisible()
    await intercept(app)
    // Hold the actual local preferences response after consuming it, in the test process only.
    await app.evaluate(() => {
      const send = globalThis.fetch
      globalThis.fetch = async (...args: Parameters<typeof fetch>) => {
        const res = await send(...args)
        if (new URL(res.url).pathname !== '/v1/preferences/personal') return res
        globalThis.fetch = send
        const content = await res.text()
        await new Promise<void>(done => Reflect.set(globalThis, 'resumeOpening', done))
        return new Response(content, { status: res.status, headers: res.headers })
      }
    })
    await page.reload()
    await expect.poll(() => app.evaluate(() => Reflect.has(globalThis, 'resumeOpening'))).toBe(true)
    const loading = page.locator('.empty-market[data-checking]')
    const entry = page.getByRole('button', { name: /查看真实行情/ })
    await expect(loading).toBeVisible()
    await expect(entry).toBeInViewport()
    await expect(page.getByRole('button', { name: /投研演练/ })).toHaveCount(0)
    await expect(welcome).toHaveCount(0)
    const initial = await entry.boundingBox()
    await screen(page, 'quick-open')
    await page.keyboard.press('Control+Shift+k')
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const field = panel.getByLabel('沪深股票代码')
    await expect(field).toBeFocused()
    await field.fill('600667')
    await page.keyboard.press('Control+Shift+k')
    await expect(page.getByRole('dialog')).toHaveCount(1)
    expect(await requests(app)).toEqual([])
    await field.press('Enter')
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    await expect(loading).toHaveCount(1)
    await app.evaluate(() => Reflect.get(globalThis, 'resumeOpening')())
    await expect(loading).toHaveCount(0)
    await expect(welcome).toBeVisible()
    await expect(field).toHaveValue('600667.SH')
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    await expect(entry).toBeVisible()
    expect(await entry.boundingBox()).toEqual(initial)
    await entry.click()
    await expect(field).toHaveValue('')
    await expect(panel.getByTestId('online-price')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+k')
    await expect(page.getByRole('combobox')).toBeFocused()
    expect(await requests(app)).toEqual(['https://api.ashareapi.com/v1/quote?code=sh600667'])
  } finally {
    await app.evaluate(() => Reflect.get(globalThis, 'resumeOpening')?.()).catch(() => {})
    await close()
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
    await page.keyboard.press('Control+Shift+k')
    await expect(panel).toHaveCount(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.keyboard.press('Control+k')
    await page.getByRole('combobox').fill('600000')
    await expect(page.getByText(/查看真实行情/)).toHaveCount(0)
    expect(await requests(app)).toHaveLength(2)
  } finally {
    await close()
  }
})

test('dark large text, a narrow chart and the main window boundary', smoke, async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('quotes-dark'))
  try {
    await intercept(app)
    await demo(page)
    await page.keyboard.press('Control+,')
    await page.getByRole('radio', { name: '深色' }).click()
    await page.getByRole('radio', { name: '130%' }).click()
    await page.keyboard.press('Escape')
    await resize(app, page, 426, 620)
    const trigger = page.getByRole('button', { name: '查看真实行情', exact: true })
    await expect(trigger).toBeInViewport()
    await trigger.click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    await panel.getByRole('button', { name: /宁德时代/ }).click()
    await panel.getByRole('button', { name: '查询行情' }).click()
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    await panel.locator('.online-evidence summary').click()
    await panel.locator('.online-evidence dd').last().scrollIntoViewIfNeeded()
    expect(
      await panel.locator('.sheet-body').evaluate(s => s.scrollWidth - s.clientWidth),
    ).toBeLessThanOrEqual(1)
    await screen(page, 'quotes-evidence-dark')
    await panel.locator('.online-evidence summary').click()
    await panel.getByRole('slider').focus()
    await page.keyboard.press('Home')
    await expect(panel.getByRole('slider')).toHaveAttribute('aria-valuenow', '1')
    expect(
      await panel.locator('.sheet-body').evaluate(s => s.scrollWidth - s.clientWidth),
    ).toBeLessThanOrEqual(1)
    await expect(panel.getByRole('heading', { name: '沪深真实行情 · 300750.SZ' })).toBeInViewport()
    await screen(page, 'quotes-dark')
    await page.keyboard.press('Escape')
    await resize(app, page, 1440, 900)
    await page.keyboard.press('Control+,')
    await page.getByText('多屏与副窗', { exact: true }).click()
    const secondary = app.waitForEvent('window')
    await page
      .getByRole('button', { name: /新开副窗/ })
      .first()
      .click()
    const child = await secondary
    await child.waitForLoadState('domcontentloaded')
    await expect(child.getByRole('button', { name: /查看真实行情/ })).toHaveCount(0)
    await child.keyboard.press('Control+Shift+k')
    await expect(child.getByRole('dialog')).toHaveCount(0)
    expect(
      await child.evaluate(async () => {
        try {
          await window.guanchao.longHistory({ symbol: '000001.SZ', adjust: 'forward' })
          return false
        } catch (e) {
          return String(e).includes('主窗口')
        }
      }),
    ).toBe(true)
    expect(
      await child.evaluate(async () => {
        try {
          await window.guanchao.historyComparison({ kind: 'index', symbol: '000001.SH' })
          return false
        } catch (err) {
          return String(err).includes('主窗口')
        }
      }),
    ).toBe(true)
    expect(
      await child.evaluate(async () => {
        try {
          await window.guanchao.quoteGroup(['600000.SH', '000001.SZ'])
          return false
        } catch (err) {
          return String(err).includes('主窗口')
        }
      }),
    ).toBe(true)
    expect(
      await child.evaluate(async () => {
        try {
          await window.guanchao.onlineQuote('600000.SH')
          return false
        } catch (err) {
          return String(err).includes('主窗口')
        }
      }),
    ).toBe(true)
    expect(
      await child.evaluate(async () => {
        try {
          await window.guanchao.referenceHistory('600000.SH')
          return false
        } catch (err) {
          return String(err).includes('主窗口')
        }
      }),
    ).toBe(true)
    expect(
      await child.evaluate(async () => {
        try {
          await window.guanchao.stockDirectory('SH')
          return false
        } catch (err) {
          return String(err).includes('主窗口')
        }
      }),
    ).toBe(true)
    expect(
      await child.evaluate(async () => {
        try {
          await window.guanchao.marketBreadth()
          return false
        } catch (err) {
          return String(err).includes('主窗口')
        }
      }),
    ).toBe(true)
    expect(
      await child.evaluate(async () => {
        try {
          await window.guanchao.adjustedHistory('600000.SH')
          return false
        } catch (err) {
          return String(err).includes('主窗口')
        }
      }),
    ).toBe(true)
    expect(
      await child.evaluate(async () => {
        try {
          await window.guanchao.dailyQuoteEvidence(new Uint8Array([1]))
          return false
        } catch (err) {
          return String(err).includes('主窗口')
        }
      }),
    ).toBe(true)
    expect(await requests(app)).toEqual(['https://api.ashareapi.com/v1/quote?code=sz300750'])
    expect(
      await child.evaluate(async () => {
        const p = window.guanchao
        return Promise.all(
          [
            p.dailyQuotePairSample(),
            p.dailyQuotePairs(new Uint8Array([1]), new Uint8Array([2])),
            p.dailyQuoteFreshnessSample(),
            p.dailyQuoteFreshness(new Uint8Array([1])),
            p.dailyJointClocksSample(),
            p.dailyJointClocks(new Uint8Array([1]), new Uint8Array([2])),
          ].map(request =>
            request.then(
              () => false,
              e => String(e).includes('主窗口'),
            ),
          ),
        )
      }),
    ).toEqual([true, true, true, true, true, true])
  } finally {
    await close()
  }
})

test('a provider failure keeps the symbol and succeeds only on an explicit second query', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('quotes-retry'))
  try {
    await intercept(app, { failFirst: true })
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const field = panel.getByLabel('沪深股票代码')
    await field.fill('300750')
    await field.press('Enter')
    await expect(panel.getByRole('alert')).toContainText('已连上行情源，但这次取数失败')
    await expect(panel.getByRole('alert')).not.toContainText('not logged')
    await expect(panel.locator('.online-result')).toHaveCount(0)
    await expect(field).toHaveValue('300750.SZ')
    const url = 'https://api.ashareapi.com/v1/quote?code=sz300750'
    expect(await requests(app)).toEqual([url])
    await panel.getByRole('button', { name: '重新查询' }).click()
    await expect(panel.getByRole('region', { name: '300750.SZ 查询结果' })).toBeVisible()
    await expect(panel.getByRole('alert')).toHaveCount(0)
    expect(await requests(app)).toEqual([url, url])
  } finally {
    await close()
  }
})

test('local quote audit remains separate from the selected stock and closes without retaining the file', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('quote-file'))
  try {
    await intercept(app)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const check = panel.locator('.quote-file')
    const heading = check.locator(':scope > summary')
    await heading.press('Enter')
    const guide = check.locator('.quote-file-guide summary')
    await guide.press('Enter')
    const template = check.getByLabel('虚构行情 CSV 模板')
    await check.getByRole('button', { name: '全选模板' }).click()
    await expect(template).toBeFocused()
    expect(
      await template.evaluate(
        (field: HTMLTextAreaElement) =>
          field.selectionStart === 0 && field.selectionEnd === field.value.length,
      ),
    ).toBe(true)
    const sample = await template.inputValue()
    await guide.press('Enter')
    async function choose(content: string) {
      const [picker] = await Promise.all([
        page.waitForEvent('filechooser'),
        check.getByRole('button', { name: /选择行情文件/ }).click(),
      ])
      await picker.setFiles({
        name: 'PRIVATE_FILE.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(content),
      })
    }
    await choose(sample)
    const result = check.getByRole('region', { name: '行情文件核对结果' })
    await expect(result).toContainText('2 行中 1 行字段齐全，1 行待核')
    await expect(result).toContainText('345.001 毫秒')
    await result.locator('summary').click()
    await expect(result).toContainText('第 3 行')
    await expect(result).toContainText('缺成交时刻、缺昨收基准、个股状态未知')
    await expect(check).not.toContainText('PRIVATE_FILE')
    await expect(panel.getByTestId('online-price')).toHaveCount(0)
    expect(await requests(app)).toEqual([])
    expect(await page.evaluate(() => window.guanchao.dailyEditions())).toEqual([])
    await screen(page, 'quote-file')
    await resize(app, page, 426, 720)
    await result.locator('summary').scrollIntoViewIfNeeded()
    expect(
      await panel.locator('.sheet-body').evaluate(s => s.scrollWidth - s.clientWidth),
    ).toBeLessThanOrEqual(1)
    await screen(page, 'quote-file-narrow')
    await choose(sample.replace('symbol', 'PRIVATE_ACCOUNT'))
    await expect(check.getByRole('alert')).toContainText('行情核对模板')
    await expect(check).not.toContainText('PRIVATE_ACCOUNT')
    await expect(result).toHaveCount(0)
    await choose(sample.trim().split('\n').slice(0, 2).join('\n'))
    await expect(result).toContainText('1 行中 1 行字段齐全')
    await result.getByRole('button', { name: '清除核对结果' }).click()
    await expect(check.getByRole('button', { name: '选择行情文件' })).toBeFocused()
    await expect(result).toHaveCount(0)
    const stock = panel.getByLabel('沪深股票代码')
    await stock.fill('600666')
    await stock.press('Enter')
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    await choose(sample)
    await expect(result).toBeVisible()
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    await expect(stock).toHaveValue('600666.SH')
    // Chromium can coalesce two native toggle events. Exercise both activations
    // in one task so hiding an old element cannot masquerade as clearing it.
    await heading.evaluate((el: HTMLElement) => {
      el.click()
      el.click()
    })
    await expect(check).toHaveAttribute('open', '')
    await expect(check.locator('.quote-file-result')).toHaveCount(0)
    await expect(check.getByRole('button', { name: '选择行情文件', exact: true })).toBeVisible()
    await choose(sample)
    await expect(result).toBeVisible()
    await heading.press('Enter')
    await expect(check.locator('.quote-file-body')).toHaveCount(0)
    await expect(result).toHaveCount(0)
    await heading.press('Enter')
    await expect(check.getByRole('button', { name: '选择行情文件' })).toBeVisible()
    await expect(result).toHaveCount(0)
    expect(await requests(app)).toEqual(['https://api.ashareapi.com/v1/quote?code=sh600666'])
  } finally {
    await close()
  }
})

test('pair evidence uses separate files, honors the last microsecond and clears on mode change', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('quote-pair'))
  try {
    await intercept(app)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const check = panel.locator('.quote-file')
    const heading = check.locator(':scope > summary')
    await heading.press('Enter')
    await check.getByRole('radio', { name: '单份检查' }).press('ArrowRight')
    const mode = check.getByRole('radio', { name: '两份同刻核对' })
    await expect(mode).toBeChecked()
    const result = check.getByRole('region', { name: '同刻核对结果' })
    const run = check.getByRole('button', { name: '核对两份文件' })
    const clear = check.getByRole('button', { name: '清除文件和结果' })
    const sample = check.getByRole('button', { name: '试用虚构样例' })
    await expect(run).toBeDisabled()
    await sample.click()
    await expect(result).toContainText('虚构样例 · 8 对同刻记录')
    await expect(result).toContainText('时间精度不同')
    await expect(result).toContainText('A 4　B 3')
    await expect(result).toContainText('修订后价格不同')
    await result.scrollIntoViewIfNeeded()
    await screen(page, 'quotes-pair-sample')
    await clear.click()
    await expect(result).toHaveCount(0)
    await expect(check.getByRole('button', { name: '选择文件 A' })).toBeFocused()
    const guide = check.locator('.quote-file-guide summary')
    await guide.press('Enter')
    const csv = await check.getByLabel('虚构行情 CSV 模板').inputValue()
    await guide.press('Enter')
    async function choose(side: string, content: string) {
      const picker = page.waitForEvent('filechooser')
      await check.getByRole('button', { name: new RegExp('文件 ' + side + '$') }).click()
      await (
        await picker
      ).setFiles({
        name: 'PRIVATE_' + side + '.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(content),
      })
    }
    await choose('A', csv)
    await expect(run).toBeDisabled()
    await expect(sample).toHaveCount(0)
    await choose('B', csv.replaceAll('SRC01', 'SRC02').replace('2914', '2915'))
    const cutoff = check.getByLabel('可用截止（上海时间，选填）')
    await cutoff.fill('2026-02-26 09:30:01.350000')
    await run.click()
    await expect(result).toContainText('没有共同事件')
    await cutoff.fill('2026-02-26 09:30:01.350001')
    await expect(result).toHaveCount(0)
    await run.click()
    await expect(result).toContainText('本机文件 · 1 对同刻记录')
    await expect(result).toContainText('A 2　B 2　可比价格不同')
    await expect(check).not.toContainText('PRIVATE_')
    await expect(result).not.toContainText('600667')
    await expect(result).not.toContainText('2915')
    await resize(app, page, 426, 620)
    await result.locator('summary').last().click()
    expect(
      await panel.locator('.sheet-body').evaluate(s => s.scrollWidth - s.clientWidth),
    ).toBeLessThanOrEqual(1)
    await screen(page, 'quotes-pair-narrow')
    await choose('B', 'PRIVATE_INPUT')
    await expect(result).toHaveCount(0)
    await run.click()
    await expect(check.getByRole('alert')).toContainText('文件 B')
    await expect(check).not.toContainText('PRIVATE')
    await expect(result).toHaveCount(0)
    await mode.press('ArrowLeft')
    await expect(check.getByRole('button', { name: '选择行情文件' })).toBeVisible()
    await mode.click()
    await expect(cutoff).toHaveValue('')
    await expect(run).toBeDisabled()
    await sample.click()
    await expect(result).toBeVisible()
    await heading.evaluate((el: HTMLElement) => {
      el.click()
      el.click()
    })
    await expect(result).toHaveCount(0)
    await expect(check.getByRole('radio', { name: '单份检查' })).toBeChecked()
    await expect(panel.getByTestId('online-price')).toHaveCount(0)
    expect(await requests(app)).toEqual([])
  } finally {
    await close()
  }
})

test('名称找代码只发市场，本机筛选和选中均不取价，关闭清除', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('names'))
  try {
    await intercept(app)
    await resize(app, page, 1440, 900)
    const open = page.getByRole('button', { name: /查看真实行情/ })
    await open.click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情', exact: true })
    const entry = panel.getByRole('button', { name: '按名称找代码' })
    await entry.click()
    const names = page.getByRole('dialog', { name: '按名称找代码' })
    const keyword = names.getByLabel('本机搜索简称或代码')
    await expect(keyword).toBeFocused()
    await keyword.fill('本机私有关键词')
    expect(await requests(app)).toHaveLength(0)
    const sh = 'https://free-api.tickflow.org/v1/exchanges/SH/instruments?type=stock'
    const sz = 'https://free-api.tickflow.org/v1/exchanges/SZ/instruments?type=stock'
    await names.getByRole('button', { name: '载入沪市' }).click()
    await expect(names).toContainText('9 条 · 排除 0 条')
    await expect(names).toContainText('未匹配')
    await keyword.fill('')
    await names.getByRole('button', { name: '下一页' }).click()
    await expect(names).toContainText('松云材料')
    await names.getByRole('button', { name: '载入深市' }).click()
    await expect(names).toContainText('7 条 · 排除 1 条')
    await expect(names).toContainText('匹配 16 条')
    await keyword.fill('云')
    await expect(names).toContainText('匹配 5 条')
    await screen(page, 'directory-wide')
    await keyword.fill('云 湖')
    const found = names.getByRole('group', { name: '匹配的证券' }).getByRole('button')
    await expect(found).toHaveCount(2)
    await keyword.press('ArrowDown')
    await expect(found.first()).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(found.last()).toBeFocused()
    for (const width of [560, 360, 426]) {
      // 426 is the supported desktop minimum. Exercise the single-column
      // panel inside a real window without changing the native minimum.
      await resize(app, page, Math.max(width, 426), 680)
      await names.evaluate((dialog, w) => {
        dialog.style.width = w === 360 ? '360px' : ''
      }, width)
      if (width === 360) expect(await names.evaluate(n => n.clientWidth)).toBe(360)
      await expect
        .poll(() =>
          names
            .locator('.sheet-body, .names-markets section')
            .evaluateAll(nodes => nodes.map(n => n.scrollWidth - n.clientWidth)),
        )
        .toEqual([0, 0, 0])
    }
    await screen(page, 'directory-narrow')
    await page.keyboard.press('ArrowUp')
    await expect(found.first()).toBeFocused()
    await page.keyboard.press('Enter')
    const field = panel.getByLabel('沪深股票代码')
    await expect(field).toBeFocused()
    await expect(field).toHaveValue('600321.SH')
    await expect(panel.locator('.directory-choice')).toContainText('云湖设备')
    expect(await requests(app)).toEqual([sh, sz])
    await panel.getByRole('button', { name: '查询行情' }).click()
    await expect(page.getByTestId('online-price')).toBeVisible()
    expect(await requests(app)).toEqual([sh, sz, 'https://api.ashareapi.com/v1/quote?code=sh600321'])
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toMatch(
      /云湖设备|云湖智慧|本机私有关键词|600321/,
    )
    await page.keyboard.press('Escape')
    await open.click()
    await entry.click()
    await expect(keyword).toHaveValue('')
    await expect(names.getByText('尚未载入')).toHaveCount(2)
    expect(await requests(app)).toHaveLength(3)
  } finally {
    await close()
  }
})

test('名称找代码拒绝错市更新，取消加载，清除后不保留旧名录', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('names-cancel'))
  try {
    await intercept(app)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const open = page
      .getByRole('dialog', { name: /沪深真实行情/ })
      .getByRole('button', { name: '按名称找代码' })
    await open.click()
    const names = page.getByRole('dialog', { name: '按名称找代码' })
    await names.getByRole('button', { name: '载入沪市' }).click()
    await names.getByRole('button', { name: '更新沪市' }).click()
    await expect(names.getByRole('alert')).toContainText('保留上次名录')
    await expect(names).toContainText('匹配 9 条')
    await names.getByRole('button', { name: '载入深市' }).click()
    await names.getByRole('button', { name: '更新深市' }).click()
    await expect(names.getByRole('button', { name: '取消载入' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(open).toBeFocused()
    await open.press('Enter')
    await expect(names).toContainText('匹配 16 条')
    await names.getByRole('button', { name: '清除名录' }).click()
    await expect(names.getByText('尚未载入')).toHaveCount(2)
    await expect(names.locator('.names-results')).toHaveCount(0)
    expect(await requests(app)).toHaveLength(4)
  } finally {
    await close()
  }
})

test('多股查询逐行核对，只发一次，可打开两份日线，缺股留空，离开面板清除', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('basket'))
  try {
    await intercept(app)
    await resize(app, page, 1440, 920)
    const open = page.getByRole('button', { name: /查看真实行情/ })
    await open.click()
    const panel = page.getByRole('dialog', { name: /沪深真实行情/ })
    const entry = panel.getByRole('button', { name: '多股查询' })
    await entry.press('Enter')
    const modal = page.getByRole('dialog', { name: '多股查询' })
    const input = modal.getByLabel('沪深股票代码', { exact: true })
    await expect(input).toBeFocused()
    const send = modal.getByRole('button', { name: /一次查询/ })
    const result = modal.getByRole('region', { name: '多股查询结果' })
    await input.fill('600321 600321.SH')
    await expect(send).toBeDisabled()
    await expect(modal).toContainText('重复')
    await input.fill('600321 600322 600323 600324 600325 600326')
    await expect(send).toBeDisabled()
    await input.fill('600321, 300123、600003')
    await modal.getByRole('button', { name: /平安银行/ }).press('Enter')
    await expect(send).toHaveText('一次查询 4 只')
    await expect.poll(() => requests(app)).toHaveLength(0)
    await send.click()
    await expect(result).toContainText('收到 3 / 4 只')
    await expect(result).toContainText('各股行情日不同')
    await expect(result.locator('li').nth(0)).toContainText('12.21 元')
    await expect(result.locator('li').nth(0)).toContainText('+8.92%')
    await expect(result.locator('li').nth(1)).toContainText('19.45 元')
    await expect(result.locator('li').nth(2)).toContainText('未补价')
    await expect(modal.getByRole('button', { name: /沪市 A 股.*600003/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await expect(result.locator('li').nth(2).getByRole('button')).toHaveCount(0)
    await expect(result.locator('li').nth(3)).toContainText('18.45 元')
    await screen(page, 'group-desk')
    const toggle = modal.locator('.gd-toggle summary')
    await toggle.press('Enter')
    const matrix = modal.getByRole('region', { name: '多股逐日对照' })
    await expect(matrix.getByRole('button', { name: '最近全组可比日' })).toBeDisabled()
    await expect(matrix.locator('.gd-row').nth(2)).toContainText('没有记录')
    await expect(matrix).toContainText('全组有价 0 日')
    await toggle.press('Enter')
    expect(await requests(app)).toEqual([
      'https://api.ashareapi.com/v1/quote?code=sh600321,sz300123,sh600003,sz000001',
    ])
    await resize(app, page, 426, 680)
    await result.evaluate(el => el.scrollIntoView({ block: 'center' }))
    await screen(page, 'group-small')
    expect(
      await modal.locator('.sheet-body').evaluate(el => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1)
    await result.getByRole('button', { name: '600321.SH 查看日线' }).press('Enter')
    await expect(modal).toHaveCount(0)
    await expect(panel.getByTestId('online-price')).toHaveText('12.21')
    await expect(panel.locator('.online-evidence')).toContainText('合查 4 只')
    await panel.getByRole('radio', { name: '同日对比' }).click()
    const region = panel.getByRole('region', { name: '本次查询同日对比' })
    await expect(region).toContainText('共同 3 日')
    expect(await requests(app)).toHaveLength(1)
    await entry.click()
    await expect(result).toContainText('收到 3 / 4 只')
    await send.click()
    await expect(modal.getByRole('alert')).toContainText('整组未更新')
    await expect(result).toContainText('上次结果')
    await send.click()
    await expect(modal.getByRole('alert')).toContainText('日期倒退')
    await expect(result).toContainText('12.21 元')
    await page.keyboard.press('Escape')
    await expect(entry).toBeFocused()
    await page.keyboard.press('Escape')
    await open.click()
    await entry.click()
    await expect(input).toHaveValue('')
    await expect(result).toHaveCount(0)
    expect(await requests(app)).toHaveLength(3)
  } finally {
    await close()
  }
})

test('多股查询取消、关窗中止、与单查共享冷却，无自动重试', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('basket-cancel'))
  try {
    await intercept(app)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const entry = page.getByRole('button', { name: '多股查询' })
    await entry.click()
    const modal = page.getByRole('dialog', { name: '多股查询' })
    const input = modal.getByLabel('沪深股票代码', { exact: true })
    const send = modal.getByRole('button', { name: /一次查询/ })
    await input.fill('600321 600001')
    await send.click()
    await expect.poll(() => requests(app)).toHaveLength(1)
    await modal.getByRole('button', { name: '取消合查' }).click()
    await expect(modal.getByRole('alert')).toContainText('已取消')
    await send.click()
    await expect.poll(() => requests(app)).toHaveLength(2)
    await page.keyboard.press('Escape')
    await entry.click()
    await input.fill('600321 600002')
    await send.click()
    await expect(modal.getByRole('alert')).toContainText('频繁')
    await expect(modal.getByRole('button', { name: /秒后重试/ })).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(page.locator('.online-form').getByRole('button', { name: /秒后重试/ })).toBeDisabled()
    expect(await requests(app)).toHaveLength(3)
  } finally {
    await close()
  }
})

test('指数对照的历史 K 线只用已取四价，缺口会留空，周月切换不外查', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('history-candles'))
  try {
    await intercept(app)
    await resize(app, page, 1440, 1000)
    const open = page.getByRole('button', { name: /查看真实行情/ })
    await open.click()
    const entry = page.getByRole('button', { name: '指数对照' })
    await entry.click()
    const modal = page.getByRole('dialog', { name: '指数对照' })
    const radio = (name: string) => modal.getByRole('radio', { name, exact: true })
    const pane = modal.getByRole('region', { name: '历史 K 线', exact: true })
    const control = pane.getByRole('slider', { name: '历史 K 线位置' })
    await modal.getByRole('button', { name: '查指数' }).click()
    await radio('指数 K 线').click()
    await expect(radio('个股 K 线')).toHaveCount(0)
    await expect(control).toHaveAttribute('aria-valuetext', /2026-12-29.*3396\.537 点/)
    await expect(pane).toContainText('已画 250 格 · 留空 1 格')
    await expect(pane.locator('.candle-gap')).toHaveCount(1)
    await expect(pane.locator('.candle-bar')).toHaveCount(39)
    await expect(pane.locator('.candle-bar.up').first()).toBeAttached()
    await expect(pane.locator('.candle-bar.down').first()).toBeAttached()
    await expect(pane.locator('.candle-bar.flat').first()).toBeAttached()
    await modal.locator('#daily-stock').fill('000001')
    await modal.getByRole('button', { name: '查个股' }).click()
    await radio('个股 K 线').click()
    await expect(control).toHaveAttribute(
      'aria-valuetext',
      /开12\.60 元.*高12\.70 元.*低12\.20 元.*收12\.50 元/,
    )
    await expect(pane).toContainText('000001.SZ')
    await expect(pane).not.toContainText('上证指数')
    await pane.evaluate(el => el.scrollIntoView({ block: 'center' }))
    await screen(page, 'candles-desk')
    await radio('20 格').click()
    await expect(pane.locator('.candle-bar')).toHaveCount(19)
    for (let i = 0; i < 10; i++) await control.press('ArrowLeft')
    await expect(control).toHaveAttribute('aria-valuetext', /^2026-12-15.*缺 1 个开市日/)
    await expect(pane.locator('figcaption')).not.toContainText('元')
    await expect(pane).toContainText('缺行日期　2026-12-15')
    await control.press('Home')
    await expect(pane.getByRole('button', { name: '上一页' })).toBeDisabled()
    await pane.getByRole('button', { name: '下一页' }).click()
    await expect(pane.getByRole('button', { name: '上一页' })).toBeEnabled()
    await control.press('End')
    await expect(control).toHaveAttribute('aria-valuetext', /^2026-12-29/)
    await radio('日 K').press('ArrowRight')
    await expect(radio('周 K')).toBeChecked()
    await control.press('ArrowLeft')
    await control.press('ArrowLeft')
    await expect(control).toHaveAttribute('aria-valuetext', /^2026-12-14 至 2026-12-20.*缺 1 个开市日/)
    await expect(pane).toContainText('缺行日期　2026-12-15')
    await screen(page, 'candles-gap')
    await radio('月 K').click()
    await control.press('ArrowLeft')
    await expect(control).toHaveAttribute('aria-valuetext', /^2026-11-01 至 2026-11-30.*元/)
    await radio('指数 K 线').click()
    await expect(radio('日 K')).toBeChecked()
    await expect(control).toHaveAttribute('aria-valuetext', /3396\.537 点/)
    await resize(app, page, 426, 680)
    await radio('20 格').click()
    await pane.evaluate(el => el.scrollIntoView({ block: 'start' }))
    await screen(page, 'candles-small')
    for (const scale of ['日 K', '周 K', '月 K']) {
      await radio(scale).click()
      expect(
        await modal.locator('.sheet-body').evaluate(el => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1)
    }
    await radio('收盘对照').click()
    await expect(pane).toHaveCount(0)
    await expect(modal).toContainText('共同 249 日')
    expect(await requests(app)).toHaveLength(2)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await open.click()
    await entry.click()
    await expect(radio('个股 K 线')).toHaveCount(0)
    await expect(pane).toHaveCount(0)
    expect(await requests(app)).toHaveLength(2)
  } finally {
    await close()
  }
})

test('指数对照保留点位精度与单侧缺口，切范围和滚动不查价', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('long-history'))
  try {
    await intercept(app)
    await resize(app, page, 1440, 1000)
    const open = page.getByRole('button', { name: /查看真实行情/ })
    await open.click()
    const entry = page.getByRole('button', { name: '指数对照' })
    await entry.press('Enter')
    const modal = page.getByRole('dialog', { name: '指数对照' })
    const chart = modal.getByRole('region', { name: '历史日线对照' })
    const slider = chart.getByRole('slider', { name: '同日对比日期' })
    const symbol = modal.locator('#daily-stock')
    const select = modal.getByRole('combobox', { name: /对照指数/ })
    const equity = modal.getByRole('button', { name: '查个股' })
    const index = modal.getByRole('button', { name: '查指数' })
    await expect(symbol).toBeFocused()
    await symbol.fill('000001.SH')
    await expect(equity).toBeDisabled()
    await symbol.fill('000001')
    await expect(equity).toBeEnabled()
    expect(await requests(app)).toHaveLength(0)
    await index.click()
    await expect(chart).toContainText('可核对 250 日')
    await expect(chart).toContainText('3396.537 点')
    await expect(chart.locator('.session-readout')).toHaveCount(1)
    await equity.click()
    await expect(chart).toContainText('共同 249 日 · 仅个股 1 日 · 仅指数 1 日')
    await expect(slider).toHaveAttribute('aria-valuetext', /000001.SZ 12.50 元.*000001.SH 3396.537 点/)
    await expect(chart.locator('.session-missing')).toHaveCount(2)
    await screen(page, 'history-index-desk')
    await slider.press('Home')
    await expect(chart.locator('.session-readout').first()).toContainText('0.00%')
    await chart.getByRole('radio', { name: '近 20 日' }).press('Enter')
    await expect(chart).toContainText('选中 20 个共同日期')
    await slider.press('ArrowLeft')
    await expect(slider).toHaveAttribute('aria-valuetext', /^2026-12-28/)
    await resize(app, page, 426, 680)
    await chart.evaluate(el => el.scrollIntoView({ block: 'start' }))
    await screen(page, 'history-index-small')
    await chart.locator('summary').click()
    await expect(chart.getByRole('cell', { name: '缺行' })).toHaveCount(2)
    expect(
      await modal.locator('.sheet-body').evaluate(el => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1)
    await select.selectOption('399006.SZ')
    await expect(modal).toContainText('仍显示上次标的')
    expect(await requests(app)).toEqual(
      ['000001.SH', '000001.SZ'].map(
        s => 'https://free-api.tickflow.org/v1/klines?symbol=' + s + '&period=1d&count=250&adjust=none',
      ),
    )
    await index.click()
    await expect(chart).toContainText('创业板指')
    await index.click()
    await expect(modal.getByRole('alert')).toContainText('保留 399006.SZ 上次结果')
    await modal
      .getByRole('region', { name: '399006.SZ 历史记录' })
      .getByRole('button', { name: '移除' })
      .click()
    await expect(chart).toContainText('可核对 250 日')
    await symbol.fill('600001')
    await equity.click()
    await expect.poll(() => requests(app)).toHaveLength(5)
    await page.keyboard.press('Escape')
    await expect(entry).toBeFocused()
    await entry.click()
    await expect(chart).toContainText('可核对 250 日')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await open.click()
    await entry.click()
    await expect(modal).toContainText('可先查任意一边')
    await expect(chart).toHaveCount(0)
    expect(await requests(app)).toHaveLength(5)
  } finally {
    await close()
  }
})

test('盘中时效按连续时段检查，样例和个人文件分开，失败与切换清空', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('quote-freshness'))
  try {
    await intercept(app)
    await resize(app, page, 1440, 900)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const heading = panel.locator('.quote-file > summary')
    await heading.press('Enter')
    const mode = panel.getByRole('radio', { name: '盘中时效' })
    await mode.click()
    const sample = panel.getByRole('button', { name: '试用断流样例' })
    const pick = panel.getByRole('button', { name: '选择时效文件' })
    const result = panel.getByRole('region', { name: '盘中时效结果' })
    const detail = result.locator('.fresh-selected')
    const periods = result.getByRole('radiogroup', { name: '检查时段' })
    const fit = async () =>
      expect(
        await panel.locator('.sheet-body').evaluate(el => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1)
    await expect(result).toHaveCount(0)
    await sample.click()
    await expect(result).toContainText('虚构断流样例 · 7,023 行')
    await expect(result).toContainText('13,977 / 14,220')
    await expect(result).toContainText('98.29%')
    await expect(periods.getByRole('radio')).toHaveCount(16)
    await expect(detail).toContainText('价格过期 177')
    await result.evaluate(el => el.scrollIntoView({ block: 'start' }))
    await fit()
    await screen(page, 'fresh-desk')
    await periods.getByRole('radio').first().press('End')
    await expect(detail).toContainText('14:45 – 14:57')
    await expect(detail).toContainText('720 / 720')
    await result.getByRole('radio', { name: '每秒', exact: true }).press('ArrowRight')
    await expect(result).toContainText('2,793 / 2,844')
    await expect(detail).toContainText('144 / 144')
    await periods.getByRole('radio').last().press('ArrowRight')
    await expect(periods.getByRole('radio').first()).toBeFocused()
    await expect(detail).toContainText('09:30 – 09:45')
    await result.getByRole('radio', { name: '每 30 秒' }).click()
    await expect(result).toContainText('464 / 474')
    await result.locator('.fresh-more summary').press('Enter')
    await expect(result).toContainText('P99 62 秒')
    await expect(result).toContainText('旧成交迟到 1 行')
    await periods.getByRole('radio').nth(10).click()
    await expect(detail).toContainText('标记停牌 2')
    await resize(app, page, 426, 680)
    await periods.evaluate(el => el.scrollIntoView({ block: 'start' }))
    await fit()
    await screen(page, 'fresh-small')
    await result.getByRole('button', { name: '清除时效结果' }).click()
    await expect(result).toHaveCount(0)
    await expect(pick).toBeFocused()
    const choose = (content: string) =>
      panel.locator('.quote-fresh input[type=file]').setInputFiles({
        name: 'PRIVATE.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(content),
      })
    const csv = await panel.getByLabel('虚构时效模板').inputValue()
    await choose(csv)
    await expect(result).toContainText('本机文件 · 4 行')
    await expect(result).toContainText('旧成交迟到 1 行')
    await expect(result).not.toContainText('600667')
    await expect(result).not.toContainText('PRIVATE')
    await choose('bad,PRIVATE\n1,2\n')
    await expect(panel.locator('.quote-fresh').getByRole('alert')).toContainText('CSV')
    await expect(result).toHaveCount(0)
    await expect(panel).not.toContainText('PRIVATE')
    await choose(csv)
    await expect(result).toBeVisible()
    await mode.press('ArrowRight')
    await expect(result).toHaveCount(0)
    await mode.click()
    await expect(result).toHaveCount(0)
    await sample.click()
    await heading.press('Enter')
    await heading.press('Enter')
    await mode.click()
    await expect(result).toHaveCount(0)
    expect(await requests(app)).toEqual([])
  } finally {
    await close()
  }
})

test('两路同查分开列够新和能比的检查点，核对、换表和离开不保留旧结果', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('joint-clocks'))
  try {
    await intercept(app)
    await resize(app, page, 1440, 976)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const heading = panel.locator('.quote-file > summary')
    await heading.press('Enter')
    const mode = panel.getByRole('radio', { name: '盘中时效' })
    await mode.click()
    const joint = panel.getByRole('radio', { name: '两路同查' })
    await joint.click()
    const sample = panel.getByRole('button', { name: '试用两路样例' })
    const compare = panel.getByRole('button', { name: '核对两路' })
    const result = panel.getByRole('region', { name: '两路时效结果' })
    const active = result.locator('.fresh-selected')
    await expect(compare).toBeDisabled()
    await sample.click()
    await expect(result).toContainText('虚构两路样例')
    await expect(result.locator('.fresh-summary strong')).toHaveText(['14,220', '13,916', '4,629', '1'])
    await expect(active).toContainText('两路都未满足 59 次')
    const times = result.getByRole('radiogroup', { name: '检查时段' }).getByRole('radio')
    await expect(times).toHaveCount(16)
    await result.getByRole('radio', { name: '同刻价差' }).click()
    await expect(active).toContainText('13:00 – 13:15 · 同刻价格不同 1 次')
    await result.evaluate(el => el.scrollIntoView({ block: 'start' }))
    await screen(page, 'joint-desk')
    await times.nth(8).press('End')
    await expect(active).toContainText('14:45 – 14:57')
    await times.last().press('ArrowRight')
    await expect(times.first()).toBeFocused()
    await result.getByRole('radio', { name: '每秒', exact: true }).press('ArrowRight')
    await expect(result.locator('.fresh-summary strong')).toHaveText(['2,844', '2,781', '926', '0'])
    await result.getByRole('radio', { name: '每 30 秒' }).click()
    await expect(result).toContainText('没有同刻同昨收的检查点，价格无法核对。')
    await expect(result.locator('.fresh-summary strong')).toHaveText(['474', '462', '0', '—'])
    await expect(result.getByRole('radio', { name: '同刻价差' })).toHaveCount(0)
    await result.locator('summary').first().press('Enter')
    await expect(result).toContainText('旧成交迟到 1 行')
    await panel.getByRole('button', { name: '清除两表' }).click()
    await expect(panel.getByRole('button', { name: '选择甲表' })).toBeFocused()
    await expect(result).toHaveCount(0)
    const csv = await panel.getByLabel('虚构时效模板').inputValue()
    const choose = (side: string, content: string) =>
      panel.getByLabel(side + '路时效 CSV').setInputFiles({
        name: 'PRIVATE.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(content),
      })
    await choose('甲', csv)
    await expect(compare).toBeDisabled()
    await choose('乙', csv)
    await compare.click()
    await expect(panel.locator('.joint-review').getByRole('alert')).toContainText('不同的来源编号')
    await expect(result).toHaveCount(0)
    await choose('乙', await readFile('docs/evidence/p2/joint-peer.csv', 'utf8'))
    await compare.click()
    await expect(result).toContainText('本机两表 · 甲 4 行，乙 4 行')
    await expect(result.locator('.fresh-summary strong')).toHaveText(['14,220', '12', '8', '1'])
    await expect(result).not.toContainText('SRC61')
    await expect(panel).not.toContainText('PRIVATE')
    await choose('甲', 'bad,PRIVATE\n1,2\n')
    await expect(result).toHaveCount(0)
    await compare.click()
    await expect(panel.locator('.joint-review').getByRole('alert')).toContainText('甲表')
    await expect(panel).not.toContainText('PRIVATE')
    await sample.click()
    await expect(result).toBeVisible()
    await expect(compare).toBeDisabled()
    await joint.press('ArrowLeft')
    await expect(result).toHaveCount(0)
    await joint.click()
    await expect(result).toHaveCount(0)
    await sample.click()
    await heading.press('Enter')
    await heading.press('Enter')
    await mode.click()
    await joint.click()
    await expect(result).toHaveCount(0)
    expect(await requests(app)).toEqual([])
  } finally {
    await close()
  }
})

test('两路同查在深色大字窄窗能从每秒切到无可比时点，清除焦点回甲表', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('joint-dark'))
  try {
    await intercept(app)
    await demo(page)
    await page.keyboard.press('Control+,')
    await page.getByRole('radio', { name: '深色' }).click()
    await page.getByRole('radio', { name: '130%' }).click()
    await page.keyboard.press('Escape')
    await resize(app, page, 426, 730)
    await page.getByRole('button', { name: '查看真实行情', exact: true }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    await panel.locator('.quote-file > summary').press('Enter')
    await panel.getByRole('radio', { name: '盘中时效' }).click()
    await panel.getByRole('radio', { name: '两路同查' }).click()
    await panel.getByRole('button', { name: '试用两路样例' }).click()
    const result = panel.getByRole('region', { name: '两路时效结果' })
    const fits = async () =>
      expect(
        await panel.locator('.sheet-body').evaluate(el => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1)
    await result.getByRole('radio', { name: '同刻价差' }).click()
    await result
      .getByRole('radiogroup', { name: '检查时段' })
      .evaluate(el => el.scrollIntoView({ block: 'start' }))
    await fits()
    await screen(page, 'joint-grid')
    await result.getByRole('radio', { name: '每 30 秒' }).click()
    await result.evaluate(el => el.scrollIntoView({ block: 'start' }))
    await fits()
    await screen(page, 'joint-small')
    await result.locator('summary').last().press('Enter')
    await fits()
    await panel.getByRole('button', { name: '清除两表' }).click()
    await expect(panel.getByRole('button', { name: '选择甲表' })).toBeFocused()
    expect(await requests(app)).toEqual([])
  } finally {
    await close()
  }
})

test('本机对照五分钟线无须查股，文件与同日在线原价比对后清空', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('five-minute'))
  try {
    await intercept(app)
    await resize(app, page, 1440, 1000)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const open = panel.getByRole('button', { name: '本机五分钟线', exact: true })
    const viewer = page.getByRole('dialog', { name: '本机五分钟线', exact: true })
    const title = viewer.locator('.five-title')
    const buttons = viewer.getByRole('button', { name: '查看虚构样例' })
    const select = viewer.getByLabel('五分钟原价 CSV')
    const header = (await readFile('docs/evidence/p19/five-minute-template.csv', 'utf8')).trim()
    const rows = Array.from({ length: 48 }, (_, n) => {
      const t = (n < 24 ? 570 : 780) + 5 * ((n % 24) + 1)
      const time =
        '20260327' +
        String(Math.floor(t / 60)).padStart(2, '0') +
        String(t % 60).padStart(2, '0') +
        '00000'
      return ['2026-03-27', time, 'sh.600667', 26.15, 26.57, 25.98, 26.25, 300, 7875, 3].join(',')
    })
    const load = (r: string[]) =>
      select.setInputFiles({
        name: 'hidden-51642.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from([header, ...r].join('\n')),
      })
    await open.press('Enter')
    await buttons.click()
    await expect(title).toContainText('虚构样例')
    await expect(viewer.locator('.five-totals')).toContainText('48 / 48')
    await screen(page, 'five-desk')
    const dates = viewer.getByRole('combobox', { name: '五分钟线日期' })
    await dates.selectOption('2')
    await expect(viewer.locator('.five-totals')).toContainText('缺段6')
    await viewFiveMinuteGap()
    async function viewFiveMinuteGap() {
      await resize(app, page, 440, 740)
      const track = viewer.getByRole('slider', { name: '五分钟结束时刻' })
      await track.press('Home')
      await expect(viewer.locator('.five-point')).toContainText('09:35')
      await track.press('End')
      await expect(viewer.locator('.five-point')).toContainText('15:00')
      const chart = viewer.locator('.five-canvas')
      const size = await chart.boundingBox()
      await chart.click({ position: { x: (size!.width * 24.5) / 48, y: 30 } })
      await expect(viewer.locator('.five-point')).toContainText('13:05 · 缺段')
      expect(await viewer.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
      await screen(page, 'five-compact')
    }
    await load(rows)
    await expect(title).toContainText('600667.SH')
    await expect(viewer).not.toContainText('hidden-51642')
    await expect(viewer.locator('.five-compare')).toBeHidden()
    await page.keyboard.press('Escape')
    await expect(viewer).toHaveCount(0)
    expect(await requests(app)).toEqual([])
    await resize(app, page, 1440, 1000)
    const field = panel.getByLabel('沪深股票代码')
    await field.fill('600667')
    await field.press('Enter')
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    await open.click()
    await expect(buttons).toBeVisible()
    await expect(title).toHaveCount(0)
    await load(rows)
    await expect(viewer.locator('.five-compare')).toContainText('同日开高低收一致')
    await load(rows.map((r, i) => (i === 47 ? r.replace('26.25', '26.2501') : r)))
    await expect(viewer.locator('.five-compare')).toContainText('收与原价不同')
    await load(rows.slice(1))
    await expect(viewer.locator('.five-compare')).toContainText('未合成四价')
    await load([...rows, rows[1]])
    await expect(viewer).toContainText('同日时段重复')
    await expect(title).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    expect(await requests(app)).toEqual(['https://api.ashareapi.com/v1/quote?code=sh600667'])
  } finally {
    await close()
  }
})

test('千日行情另点对照才发送所选两天，换日期不补发，不混入派现金额', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('pair-prices'))
  try {
    await intercept(app, { lengthy: true })
    await resize(app, page, 1440, 980)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    await page.getByRole('button', { name: '千日行情', exact: true }).click()
    const modal = page.getByRole('dialog', { name: '千日行情' })
    const button = (name: string) => modal.getByRole('button', { name, exact: true })
    const quote = modal.getByRole('region', { name: '两家前复权对照' })
    const choose = modal.getByRole('combobox', { name: '后一开市日' })
    const open = modal.getByText('对照另一家的前复权', { exact: true })
    const code = modal.getByLabel('股票代码', { exact: true })
    const storage = () => page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
    const before = await storage()
    await code.fill('600667')
    await button('查询原价').click()
    await expect(modal.getByRole('radio', { name: '原价 K 线' })).toBeVisible()
    await button('查询比例前复权').click()
    await modal.getByRole('radio', { name: '复权比例' }).click()
    await modal.getByLabel('含税现金（元）').fill('0.12679')
    const days = await modal.locator('.ratio-day > b').allTextContents()
    expect(days).toHaveLength(2)
    await open.press('Enter')
    expect(await requests(app)).toHaveLength(2)
    await button('查询这两天的前复权').press('Enter')
    await expect(quote).toContainText('两日八项')
    await expect(quote.locator('article')).toHaveCount(4)
    const url =
      'https://api.ashareapi.com/v1/kline?code=sh600667&period=day&count=2&start=' +
      days[0] +
      '&end=' +
      days[1]
    expect((await requests(app)).slice(2)).toEqual([url])
    await expect(quote).toContainText('24.005')
    await modal.locator('.paired-box').evaluate(el => el.scrollIntoView({ block: 'start' }))
    await screen(page, 'pair-prices-wide')
    await button(days[1]).click()
    await expect(quote).toContainText('24.17')
    await resize(app, page, 440, 780)
    await quote.evaluate(el => el.scrollIntoView({ block: 'start' }))
    await screen(page, 'pair-prices-small')
    expect(
      await modal.locator('.sheet-body').evaluate(el => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1)
    expect(await requests(app)).toHaveLength(3)
    await button('刷新这两天的前复权').click()
    await expect(modal.locator('.paired-box [role=alert]')).toContainText(
      '没有返回所选日线。 保留上次对照',
    )
    await expect(modal.locator('.paired-box [role=alert]')).toHaveAttribute('data-quote-issue', 'empty')
    await expect(quote).toContainText('24.17')
    await button('更早一对').click()
    await expect(quote).toHaveCount(0)
    await expect(modal.getByLabel('含税现金（元）')).toHaveValue('')
    await expect(modal.locator('.paired-box [role=alert]')).toHaveCount(0)
    await choose.selectOption(days[1])
    await open.press('Enter')
    expect((await requests(app)).slice(2)).toEqual([url, url])
    await button('查询这两天的前复权').click()
    await expect(button('取消核对')).toBeVisible()
    await expect(code).toBeDisabled()
    await expect.poll(async () => (await requests(app)).length).toBe(5)
    await button('取消这两天的查询').click()
    await expect.poll(() => app.evaluate(() => Reflect.get(globalThis, 'pairAborted'))).toBe(3)
    await expect(modal.locator('.paired-box [role=alert]')).toContainText('已取消查询')
    await expect(modal.locator('.paired-box [role=alert]')).toHaveAttribute(
      'data-quote-issue',
      'cancelled',
    )
    await expect(code).toBeEnabled()
    await button('查询这两天的前复权').click()
    await expect(modal.locator('.paired-box [role=alert]')).toContainText('请求受限')
    await expect(modal.locator('.paired-box [role=alert]')).toHaveAttribute('data-quote-issue', 'limit')
    await expect(modal.getByText(/秒后可再次手动查询/)).toBeVisible()
    await expect(button('查询这两天的前复权')).toBeDisabled()
    await button('更早一对').click()
    await expect(code).toBeEnabled()
    await expect(quote).toHaveCount(0)
    await expect(modal.locator('.paired-box [role=alert]')).toHaveCount(0)
    expect((await requests(app)).slice(2)).toEqual([url, url, url])
    await button('清空').click()
    await expect(code).toHaveValue('')
    expect(await storage()).toBe(before)
  } finally {
    await close()
  }
})

test('千日行情只用现有两次手查核对相邻日比例，换日和缺项都清除派现试算', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('ratios'))
  try {
    await intercept(app, { lengthy: true })
    await resize(app, page, 1450, 1020)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    await page.getByRole('button', { name: '千日行情', exact: true }).click()
    const modal = page.getByRole('dialog', { name: '千日行情' })
    const button = (name: string) => modal.getByRole('button', { name, exact: true })
    const radio = (name: string) => modal.getByRole('radio', { name, exact: true })
    const code = modal.getByLabel('股票代码', { exact: true })
    const storage = () => page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
    const before = await storage()
    await code.fill('000001')
    await button('查询原价').click()
    await expect(radio('原价 K 线')).toBeVisible()
    await expect(radio('复权比例')).toHaveCount(0)
    await button('查询比例前复权').click()
    await expect(radio('同日价格')).toBeChecked()
    const inspect = modal.getByRole('region', { name: '相邻日比例核对' })
    await expect(inspect).toHaveCount(0)
    await radio('同日价格').press('ArrowRight')
    await expect(radio('复权比例')).toBeChecked()
    const cash = inspect.getByLabel('含税现金（元）')
    const amount = inspect.locator('.ratio-check')
    const filter = inspect.getByRole('combobox', { name: '日期范围' })
    const date = inspect.getByRole('combobox', { name: '后一开市日' })
    const unit = inspect.getByRole('combobox', { name: '公告单位' })
    await expect(inspect.locator('[data-count]')).toHaveText([
      '1000 对',
      '2 对',
      '0 对',
      '994 对',
      '4 对',
      '0 对',
    ])
    await expect(filter).toHaveValue('changed')
    await expect(date.locator('option')).toHaveCount(2)
    await expect(inspect.locator('.ratio-values')).toHaveAttribute('data-result', 'rise')
    await cash.fill('1e2')
    await expect(cash).toHaveAttribute('aria-invalid', 'true')
    await expect(amount).toContainText('正数')
    await cash.fill('0.125')
    await expect(amount).toContainText('每股 0.125000000 元')
    await expect(amount).toContainText('扣减后按分取整')
    const exact = await amount.innerText()
    await unit.selectOption('ten')
    await expect(cash).toHaveValue('')
    await cash.fill('1.25')
    expect(await amount.innerText()).toBe(exact)
    await inspect.evaluate(el => el.scrollIntoView({ block: 'start' }))
    await screen(page, 'ratio-desk')
    const first = await date.inputValue()
    await button('更早一对').click()
    await expect(cash).toHaveValue('')
    await expect(unit).toHaveValue('share')
    await expect(amount).toBeEmpty()
    await expect(date).not.toHaveValue(first)
    await date.press('Home')
    await expect(date).toHaveValue(first)
    await cash.fill('0.125')
    await filter.selectOption('incomplete')
    await expect(cash).toHaveCount(0)
    await expect(date.locator('option')).toHaveCount(4)
    await expect(inspect).toContainText('复权缺行')
    await expect(inspect).not.toContainText('0.125000000')
    await date.press('End')
    await expect(inspect).toContainText('原价缺行')
    await filter.selectOption('all')
    await expect(date.locator('option')).toHaveCount(1000)
    await expect(inspect.locator('.ratio-values')).toHaveAttribute('data-result', 'near')
    await date.selectOption(first)
    await cash.fill('0.125')
    await resize(app, page, 440, 780)
    await inspect.evaluate(el => el.scrollIntoView({ block: 'start' }))
    expect(
      await modal.locator('.sheet-body').evaluate(el => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1)
    await screen(page, 'ratio-compact')
    await button('清除金额').click()
    await expect(amount).toBeEmpty()
    await cash.fill('0.25')
    await radio('复权 K 线').click()
    await expect(inspect).toHaveCount(0)
    async function examine(venue: 'SH' | 'SZ') {
      const probe = await inspectLongRatios(modal, venue, 1000)
      expect(probe.qualityWarning).toBe(false)
      expect(probe.summary).toEqual([1000, 2, 0, 994, 4, 0])
      expect(probe.scores).toHaveLength(venue === 'SH' ? 4 : 7)
      expect(probe.scores.filter(v => v.primary)).toHaveLength(venue === 'SH' ? 3 : 7)
      expect(
        probe.scores.every(s => s.state === 'near' && 'match' in s && s.match === 'different'),
      ).toBe(true)
      await radio('原价 K 线').click()
    }
    await examine('SZ')
    await radio('复权比例').click()
    await expect(cash).toHaveValue('')
    await cash.fill('0.25')
    await code.fill('600667')
    await expect(inspect).toHaveCount(0)
    await expect(radio('复权比例')).toHaveCount(0)
    expect(await requests(app)).toHaveLength(2)
    await button('查询原价').click()
    await expect(radio('原价 K 线')).toBeVisible()
    await button('查询比例前复权').click()
    await expect(radio('同日价格')).toBeChecked()
    await examine('SH')
    expect(await requests(app)).toHaveLength(4)
    expect(await storage()).toBe(before)
  } finally {
    await close()
  }
})

test('千日行情单次手查，前复权和原价不混用，核对缺行、失效、窄窗与取消', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('long-history-stock'))
  try {
    await intercept(app, { lengthy: true })
    await resize(app, page, 1440, 1000)
    const storage = () => page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const before = await storage()
    const entry = page.getByRole('button', { name: '千日行情', exact: true })
    await entry.press('Enter')
    const modal = page.getByRole('dialog', { name: '千日行情' })
    const code = modal.getByLabel('股票代码', { exact: true })
    const button = (name: string) => modal.getByRole('button', { name, exact: true })
    const radio = (name: string) => modal.getByRole('radio', { name, exact: true })
    const chart = modal.getByRole('region', { name: '历史 K 线', exact: true })
    const pair = modal.getByRole('region', { name: '两种价格同日对照' })
    const point = pair.getByRole('slider', { name: '同日价格位置' })
    async function aligned() {
      const layout = await pair.locator('.long-chart').evaluate(el => {
        const box = el.querySelector('svg')!.getBoundingClientRect()
        const end = el.querySelector('.long-axis')!.getBoundingClientRect()
        const labels = Array.from(el.querySelectorAll('.long-bounds span'))
        return (
          labels.length === 2 &&
          labels.every(label => {
            const range = document.createRange()
            range.selectNodeContents(label)
            const rect = range.getBoundingClientRect()
            return (
              range.getClientRects().length === 1 &&
              rect.left >= box.right &&
              rect.right <= el.getBoundingClientRect().right + 1
            )
          }) &&
          Math.abs(box.right - end.right) < 1 &&
          box.width > 180
        )
      })
      expect(layout).toBe(true)
    }
    await expect(code).toBeFocused()
    await code.fill('000001.SH')
    await expect(button('查询原价')).toBeDisabled()
    await code.fill('000001')
    expect(await requests(app)).toEqual([])
    await button('查询原价').click()
    await expect(chart).toContainText('按不复权日线核对 1000 日')
    await expect(chart).toContainText('已画 1000 格 · 留空 1 格')
    await radio('周 K').click()
    await radio('月 K').click()
    expect(await requests(app)).toHaveLength(1)
    await button('查询比例前复权').click()
    await expect(pair).toContainText('全段共同 999 日 · 仅原价 1 日 · 仅复权 1 日 · 均缺 0 日')
    await expect(point).toHaveAttribute('aria-valuetext', /2026-12-29.*25.00 元.*≈25.000000/)
    await point.press('Home')
    await expect(point).toHaveAttribute('aria-valuetext', /2022-.*原价.*比例前复权/)
    await radio('最高').click()
    await expect(point).toHaveValue('1')
    await radio('近 60 日').click()
    await expect(point).toHaveValue('60')
    for (let i = 0; i < 11; i++) await point.press('ArrowLeft')
    await expect(point).toHaveAttribute('aria-valuetext', /比例前复权 缺行/)
    await expect(pair).toContainText('不可比较')
    await radio('收盘').click()
    await radio('全部').click()
    await point.press('Home')
    await modal.locator('.long-evidence summary').press('Enter')
    await expect(modal.locator('.long-evidence')).toContainText('按请求关联代码')
    await modal.locator('.long-evidence summary').press('Enter')
    await aligned()
    await screen(page, 'long-desk')
    await resize(app, page, 440, 780)
    await radio('近 250 日').click()
    await point.press('Home')
    await pair.evaluate(el => el.scrollIntoView({ block: 'start' }))
    await aligned()
    await screen(page, 'long-compact')
    await pair.locator('summary').press('Enter')
    await expect(pair.getByRole('region', { name: '所选日四价' })).toContainText(/\d+\.\d{7}/)
    expect(
      await modal.locator('.sheet-body').evaluate(el => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1)
    await radio('复权 K 线').click()
    await radio('月 K').click()
    await expect(chart).toContainText('按比例前复权日线核对 1000 日')
    await chart.getByRole('slider', { name: '历史 K 线位置' }).press('ArrowLeft')
    await expect(chart.locator('figcaption')).toContainText('≈')
    await chart.evaluate(el => el.scrollIntoView({ block: 'start' }))
    await screen(page, 'long-candles')
    expect(
      await modal.locator('.sheet-body').evaluate(el => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1)
    expect(await requests(app)).toEqual(
      ['none', 'forward'].map(
        k => 'https://free-api.tickflow.org/v1/klines?symbol=000001.SZ&period=1d&count=1000&adjust=' + k,
      ),
    )
    await button('刷新原价').click()
    await expect(modal.getByRole('alert')).toContainText('仍显示上次结果')
    await expect(chart).toContainText('1000 日')
    await code.fill('600001')
    await expect(chart).toHaveCount(0)
    await expect(pair).toHaveCount(0)
    await button('查询原价').click()
    await expect.poll(() => requests(app)).toHaveLength(4)
    await page.keyboard.press('Escape')
    await expect(entry).toBeFocused()
    await expect.poll(() => app.evaluate(() => Reflect.get(globalThis, 'longAborted'))).toBe(true)
    await entry.click()
    await expect(code).toHaveValue('')
    await expect(modal.locator('.long-evidence')).toHaveCount(0)
    expect(await storage()).toBe(before)
  } finally {
    await close()
  }
})

test('收盘概览按各自数据日列示，两份摘要和已查指数只在本机核对', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('market-close'))
  try {
    await intercept(app)
    await resize(app, page, 1440, 1000)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const dialog = page.getByRole('dialog', { name: '沪深真实行情' })
    const trigger = dialog.getByRole('button', { name: '收盘概览' })
    await dialog.getByLabel('沪深股票代码').fill('600667')
    await dialog.getByRole('button', { name: '指数对照' }).click()
    const history = page.getByRole('dialog', { name: '指数对照' })
    await history.getByRole('button', { name: '查指数' }).click()
    await expect(history).toContainText('可核对 250 日')
    await page.keyboard.press('Escape')
    await trigger.press('Enter')
    const panel = page.getByRole('dialog', { name: '收盘概览' })
    const prices = panel.getByRole('region', { name: '指数与成交额' })
    const counts = panel.getByRole('region', { name: '涨跌家数' })
    const pick = (name: string) => panel.getByRole('button', { name, exact: true })
    expect(await requests(app)).toHaveLength(1)
    await expect(pick('查询指数与成交额')).toBeFocused()
    await pick('查询指数与成交额').press('Enter')
    await expect(prices).toContainText('数据日期 2026-12-29')
    await expect(prices).toContainText('来源标注的请求日期 2026-12-30')
    await expect(prices).toContainText('16457.30 亿元')
    await expect(prices.locator('li')).toHaveCount(3)
    await expect(prices).not.toContainText('ignored market text')
    await prices.locator('.closing-check summary').click()
    await expect(prices).toContainText('三项中 1 项数值不同')
    await expect(prices).toContainText('差 +0.0001 点')
    expect(await requests(app)).toHaveLength(2)
    await pick('查询涨跌家数').click()
    await expect(counts).toContainText('48.00%')
    await expect(counts).toContainText('数据日期 2026-12-28')
    await expect(panel.getByRole('status')).toContainText('日期不同')
    await expect(counts.locator('dd')).toHaveText(['2400', '100', '2500', '40', '5000', '25'])
    await screen(page, 'close-desk')
    await pick('刷新涨跌家数').click()
    await expect(panel.getByRole('status')).toContainText('日期相同')
    await pick('刷新指数与成交额').click()
    await expect(panel.getByRole('alert')).toContainText('返回日期早于上次。 保留上次结果')
    await expect(prices).toContainText('数据日期 2026-12-29')
    await resize(app, page, 440, 780)
    await counts.scrollIntoViewIfNeeded()
    expect(
      await panel.locator('.sheet-body').evaluate(s => s.scrollWidth - s.clientWidth),
    ).toBeLessThanOrEqual(1)
    await screen(page, 'close-compact')
    await pick('清除概览').click()
    await expect(counts).toHaveCount(0)
    await expect(prices).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
    await expect(dialog.getByLabel('沪深股票代码')).toHaveValue('600667')
    await trigger.click()
    await expect(panel).toContainText('先选一类汇总')
    const root = 'https://api.ashareapi.com/v1/market-overview?type='
    expect((await requests(app)).slice(1)).toEqual(
      ['trade', 'updown', 'updown', 'trade'].map(k => root + k),
    )
  } finally {
    await close()
  }
})

test('多股查询逐日对照在同一回包选日期，保留全空日并区分缺前价', smoke, async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('group-days'))
  try {
    await intercept(app, { lengthy: true })
    await resize(app, page, 1480, 1040)
    const open = page.getByRole('button', { name: /查看真实行情/ })
    await open.click()
    const basket = page.getByRole('button', { name: '多股查询' })
    await basket.click()
    const sheet = page.getByRole('dialog', { name: '多股查询' })
    const input = sheet.getByLabel('沪深股票代码', { exact: true })
    const days = sheet.getByRole('region', { name: '多股逐日对照' })
    await input.fill('600321 300123 600322 300124 600325')
    await sheet.getByRole('button', { name: '一次查询 5 只' }).click()
    const toggle = sheet.locator('.gd-toggle summary')
    await expect(toggle).toBeVisible()
    await expect(days).toHaveCount(0)
    await toggle.press('Enter')
    const slider = days.getByRole('combobox', { name: '多股对照日期' })
    const columns = days.locator('.gd-column')
    const rows = days.locator('.gd-row')
    const note = days.getByRole('status')
    const show = async () => days.evaluate(el => el.scrollIntoView({ block: 'start' }))
    const fits = async () =>
      expect(
        await sheet.locator('.sheet-body').evaluate(el => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1)
    await expect(note).toContainText('2026-12-29')
    await expect(columns).toHaveCount(30)
    await expect(rows).toHaveCount(5)
    await expect(rows.nth(1)).toContainText('这一天没有记录')
    await expect(rows.first()).toContainText('10.25 元')
    await expect(note).toContainText('缺记录 1')
    await expect(slider).toHaveValue('29')
    await show()
    await fits()
    await screen(page, 'days-desk')
    const latest = days.getByRole('button', { name: '最近全组可比日' })
    await latest.click()
    await expect(latest).toBeDisabled()
    await expect(slider).toHaveValue('28')
    await expect(note).toContainText('缺记录 0')
    await expect(note).toContainText('缺前价 0')
    await columns.nth(28).press('Home')
    await expect(slider).toHaveValue('0')
    await expect(columns.first()).toBeFocused()
    await expect(days.getByRole('button', { name: '上一个计划开市日' })).toBeDisabled()
    await columns.first().press('ArrowRight')
    await expect(slider).toHaveValue('1')
    await columns.nth(1).press('End')
    await expect(slider).toHaveValue('29')
    await columns.last().press('ArrowLeft')
    await expect(columns.nth(28)).toBeFocused()
    await columns.nth(17).click()
    await expect(note).toContainText('缺记录 5')
    await expect(rows.filter({ hasText: '这一天没有记录' })).toHaveCount(5)
    await days.getByRole('button', { name: '下一个计划开市日' }).click()
    await expect(note).toContainText('缺前价 5')
    await expect(rows.first()).toContainText('缺前价')
    await slider.selectOption('25')
    await expect(rows.nth(1)).toContainText('0.00%')
    for (const width of [426, 440, 620, 920]) {
      await resize(app, page, width, 800)
      await fits()
    }
    await resize(app, page, 440, 832)
    await show()
    await screen(page, 'days-small')
    await input.fill('600321 300123')
    await expect(days).toContainText('上次合查 · 5 只')
    await expect(rows).toHaveCount(5)
    // Native details can coalesce close + reopen into a single toggle.
    await toggle.evaluate((el: HTMLElement) => {
      el.click()
      el.click()
    })
    await expect(slider).toHaveValue('29')
    await slider.selectOption('25')
    await expect(slider).toHaveValue('25')
    await toggle.press('Enter')
    await expect(days).toHaveCount(0)
    await expect(sheet.locator('.gd')).toHaveCount(0)
    await toggle.press('Enter')
    await expect(slider).toHaveValue('29')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await open.click()
    await basket.click()
    await expect(input).toHaveValue('')
    await expect(toggle).toHaveCount(0)
    expect(await requests(app)).toEqual([
      'https://api.ashareapi.com/v1/quote?code=sh600321,sz300123,sh600322,sz300124,sh600325',
    ])
  } finally {
    await close()
  }
})

test('首页多股查询把计划开市日、跨年缺口与报价日期分开，查日历不再请求', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('home-dates'))
  try {
    await intercept(app, { lengthy: true })
    await resize(app, page, 1450, 1020)
    const jump = async (when: string) => {
      await page.clock.setFixedTime(new Date(when))
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    }
    // Fixed local clocks in both processes of this fixture. No provider is contacted.
    await app.evaluate(() => {
      Date.now = () => Date.parse('2027-01-01T03:05:00Z')
    })
    await jump('2026-12-31T15:59:59.999Z')
    await expect(page.getByText(/北京 2026-12-31 · 计划开市/)).toBeVisible()
    await jump('2026-12-31T16:00:00.000Z')
    await expect(page.getByText(/北京 2027-01-01 · 计划休市/)).toBeVisible()
    await jump('2027-01-01T03:06:00Z')
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const modal = page.getByRole('dialog', { name: '沪深真实行情' })
    for (const code of ['600321.SH', '300123.SZ', '600322.SH', '300124.SZ', '600325.SH']) {
      await modal.getByLabel('沪深股票代码').fill(code)
      await modal.getByRole('button', { name: '收藏代码' }).click()
    }
    await page.keyboard.press('Escape')
    const board = page.getByRole('region', { name: '收藏行情' })
    const summary = board.locator('.ss-calendar summary')
    await expect(summary).toContainText('前一开市日 2026-12-31')
    await expect(summary).toContainText('下一开市日 2027-01-04')
    expect(await requests(app)).toEqual([])
    await board.getByRole('button', { name: '查询本页 5 只' }).click()
    await expect(board.getByText('较上一开市日早 2 个开市日')).toHaveCount(4)
    await expect(board.getByText('较上一开市日早 3 个开市日')).toHaveCount(1)
    await summary.press('Enter')
    const schedule = board.getByRole('region', { name: '沪深开市安排' })
    const days = schedule.getByRole('group', { name: '三周日历' })
    const selected = days.locator('button[aria-pressed=true]')
    const read = schedule.locator('.ss-read')
    await expect(days.getByRole('button')).toHaveCount(21)
    await selected.press('ArrowLeft')
    await expect(selected).toBeFocused()
    await expect(read).toContainText('本周、本月、本季、本年最后一个计划开市日')
    await selected.press('ArrowLeft')
    await selected.press('ArrowLeft')
    await expect(read).toContainText('本页 4 只')
    await expect(days.locator('i')).toHaveCount(2)
    await screen(page, 'sessions-wide')
    await resize(app, page, 440, 840)
    await summary.evaluate(node => node.scrollIntoView({ block: 'start' }))
    await screen(page, 'sessions-small')
    for (const el of [schedule, days, summary, board])
      expect(await el.evaluate(n => n.scrollWidth - n.clientWidth)).toBeLessThanOrEqual(1)
    await selected.press('Home')
    await expect(read).toContainText('本页 1 只')
    await selected.press('ArrowUp')
    await selected.press('ArrowUp')
    await expect(read).toContainText('2026-12-14')
    await expect(selected).toBeFocused()
    await schedule.getByRole('button', { name: '今天', exact: true }).click()
    await expect(read).toContainText('2027-01-01 · 计划休市')
    await selected.press('ArrowRight')
    await expect(read).toContainText('2027-01-02 · 计划休市')
    await expect(read).toContainText('本页没有最新记录落在这一天的股票')
    await summary.evaluate((el: HTMLElement) => {
      el.click()
      el.click()
    })
    await expect(read).toContainText('2027-01-01 · 计划休市')
    await expect(days.locator('i')).toHaveCount(2)
    await jump('2027-01-01T03:04:00Z')
    await expect(board).toContainText('本机时钟待核')
    await expect(board.locator('.wd-older')).toHaveCount(0)
    await expect(days.locator('i')).toHaveCount(0)
    await jump('2027-01-04T03:30:00Z')
    await expect(read).toContainText('2027-01-04 · 计划开市')
    await board.getByRole('button', { name: '清空报价' }).click()
    await expect(days.locator('i')).toHaveCount(0)
    await jump('2028-01-02T03:00:00Z')
    await expect(schedule).toHaveCount(0)
    await expect(board).toContainText('超出 2025 至 2027 年开市日历范围')
    expect(await requests(app)).toHaveLength(1)
  } finally {
    await close()
  }
})

test('首页多股查询按收藏分页，重开只恢复代码，切页不发请求', async ({}, info) => {
  const root = info.outputPath('pins-home')
  const saved = ['600321.SH', '300123.SZ', '600322.SH', '300124.SZ', '600325.SH', '600000.SH']
  const { app, page, close } = await launch(root)
  try {
    await intercept(app, { lengthy: true })
    await resize(app, page, 1450, 1020)
    const open = page.getByRole('button', { name: /查看真实行情/ })
    const modal = page.getByRole('dialog', { name: '沪深真实行情' })
    const board = page.getByRole('region', { name: '收藏行情' })
    const button = (name: string) => board.getByRole('button', { name, exact: true })
    const fit = async () =>
      expect(await board.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await expect(board).toHaveCount(0)
    await open.click()
    for (const code of saved) {
      await modal.getByLabel('沪深股票代码').fill(code)
      await modal.getByRole('button', { name: '收藏代码' }).click()
    }
    await page.keyboard.press('Escape')
    await expect(board).toBeVisible()
    await expect(page.getByRole('heading', { name: '我的行情' })).toBeVisible()
    await expect(button('上一页收藏')).toBeDisabled()
    await expect(board.locator('li')).toHaveCount(5)
    await expect(board.getByRole('status')).toHaveText('尚无报价')
    expect(await requests(app)).toEqual([])
    await fit()
    await screen(page, 'watch-start')
    await button('查询本页 5 只').press('Enter')
    await expect(board.getByRole('status')).toContainText('收到 5 / 5 只')
    expect(await requests(app)).toEqual([
      'https://api.ashareapi.com/v1/quote?code=sh600321,sz300123,sh600322,sz300124,sh600325',
    ])
    await expect(board).toContainText('行情日不同')
    await expect(board.getByText('非今日行情')).toHaveCount(5)
    await expect(board.locator('time')).toHaveText([
      '2026-12-29',
      '2026-12-28',
      '2026-12-29',
      '2026-12-29',
      '2026-12-29',
    ])
    await button('600321.SH 查看日线').press('Enter')
    const figure = board.getByRole('slider')
    await expect(figure).toBeFocused()
    await expect(button('600321.SH 查看日线')).toHaveAccessibleDescription(/2026-12-29.*10.25 元/)
    await expect(figure).toHaveAttribute('aria-valuenow', '29')
    await figure.press('ArrowLeft')
    await expect(figure).toHaveAttribute('aria-valuenow', '28')
    await fit()
    await screen(page, 'watch-desk')
    const intervals = board.locator('.online-gaps')
    await expect(board.locator('.online-gap[data-kind=missing]')).toHaveCount(1)
    await expect(intervals).toContainText('缺 1 个计划开市日记录')
    await intervals.locator('summary').first().press('Enter')
    await intervals.getByRole('button', { name: /定位/ }).press('Enter')
    await expect(figure).toBeFocused()
    await expect(figure).toHaveAttribute('aria-valuenow', '18')
    await expect(figure).toHaveAttribute('aria-valuetext', /缺 1 个计划开市日记录/)
    await figure.press('ArrowLeft')
    await expect(figure).toHaveAttribute('aria-valuenow', '17')
    await expect(figure).toHaveAttribute('aria-valuetext', /缺 1 个计划开市日记录/)
    await resize(app, page, 440, 840)
    await fit()
    await intervals.evaluate(el => el.scrollIntoView({ block: 'end' }))
    await screen(page, 'bar-gaps-small')
    await button('回到 600321.SH').click()
    await expect(button('600321.SH 查看日线')).toBeFocused()
    await board.getByRole('heading', { name: /本机收藏/ }).scrollIntoViewIfNeeded()
    await fit()
    await screen(page, 'watch-compact')
    await button('下一页收藏').click()
    await expect(board.locator('li')).toHaveCount(1)
    await expect(figure).toHaveCount(0)
    await expect(board.getByRole('status')).toHaveText('尚无报价')
    await expect(button('下一页收藏')).toBeDisabled()
    expect(await requests(app)).toHaveLength(1)
    await button('查询本页 1 只').click()
    await expect(board).toContainText('源端旧缓存')
    await expect(board).toContainText('行情源已降级')
    await button('600000.SH 查看日线').click()
    await expect(board).toContainText('按请求关联')
    await expect(figure).toHaveAttribute('aria-valuenow', '30')
    await button('上一页收藏').click()
    await expect(board.getByRole('status')).toContainText('收到 5 / 5 只')
    await expect(figure).toHaveCount(0)
    await expect(board).not.toContainText('源端旧缓存')
    expect(await requests(app)).toHaveLength(2)
    await button('清空报价').click()
    await expect(board.locator('time')).toHaveCount(0)
    await button('下一页收藏').click()
    await expect(board.locator('time')).toHaveCount(0)
    await button('上一页收藏').click()
    await button('查询本页 5 只').click()
    await expect(board.locator('time')).toHaveCount(5)
    await page.keyboard.press('Control+Shift+k')
    await expect(board).toHaveCount(0)
    await expect(modal.getByTestId('online-price')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(board.getByRole('status')).toHaveText('尚无报价')
    expect(await requests(app)).toHaveLength(3)
    expect(await page.evaluate(() => window.guanchao.preferences('personal'))).toMatchObject({
      groups: [{ symbols: [] }],
    })
    expect(
      await page.evaluate(() => JSON.parse(localStorage.getItem('guanchao.online.pins.v1')!)),
    ).toEqual(saved)
    await button('查询本页 5 只').click()
    await expect(board.locator('time')).toHaveCount(5)
  } finally {
    await close()
  }
  const reopened = await launch(root)
  try {
    await intercept(reopened.app)
    const after = reopened.page
    const board = after.getByRole('region', { name: '收藏行情' })
    await expect(board.getByRole('status')).toHaveText('尚无报价')
    await expect(board.locator('time')).toHaveCount(0)
    await expect(board.locator('li')).toHaveCount(5)
    await after.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = after.getByRole('dialog', { name: '沪深真实行情' })
    await panel.getByRole('button', { name: saved[0], exact: true }).click()
    await panel.getByRole('button', { name: '移除收藏' }).click()
    await after.keyboard.press('Escape')
    await expect(board).not.toContainText(saved[0])
    await expect(board).toContainText('600000.SH')
    await expect(board.getByRole('button', { name: '下一页收藏' })).toHaveCount(0)
    await after.getByRole('button', { name: '体验演示', exact: true }).click()
    await at(after, 'DEMO01', '14:32:08')
    await expect(board).toHaveCount(0)
    expect(await requests(reopened.app)).toEqual([])
  } finally {
    await reopened.close()
  }
})

test('首页多股查询与上次比较按共同日期列差异，缺股不跨轮且失败不推进', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('watch-refresh'))
  try {
    await resize(app, page, 1480, 1040)
    await intercept(app, { compare: true })
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const modal = page.getByRole('dialog', { name: '沪深真实行情' })
    for (const code of ['600321', '300123', '600003']) {
      await modal.getByLabel('沪深股票代码').fill(code)
      await modal.getByRole('button', { name: '收藏代码' }).click()
    }
    await page.keyboard.press('Escape')
    const board = page.getByRole('region', { name: '收藏行情' })
    const block = board.locator('.wr-review')
    const expand = block.locator(':scope > summary')
    const refresh = board.getByRole('button', { name: '刷新本页 3 只' })
    const storage = () => page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
    const initial = await storage()
    await board.getByRole('button', { name: '查询本页 3 只' }).click()
    await expect(refresh).toBeEnabled()
    await expect(block).toHaveCount(0)
    await refresh.click()
    await expect(expand).toContainText('可比 1 / 3 只 · 有差异 1 只')
    await expect(board.getByRole('button', { name: '300123.SZ 未返回' })).toBeDisabled()
    await expand.press('Enter')
    await expect(block.getByText('本次补齐', { exact: true })).toBeVisible()
    const grid = block.getByRole('table')
    await expect(grid).toHaveAccessibleName('2026-06-25 七项原数')
    await expect(grid.locator('[data-state="different"]')).toHaveCount(3)
    await expect(grid).toContainText('15590000.00000001 元')
    await expect(block.locator('.wr-count b')).toHaveText(['4', '2', '1', '1'])
    const fit = () =>
      block.evaluate(n =>
        [n, ...n.querySelectorAll('table,tr,td,select,summary,button,.wr-clock,.wr-body')]
          .filter(e => e.scrollWidth > e.clientWidth + 1)
          .map(e => [e.nodeName, e.scrollWidth, e.clientWidth]),
      )
    await block.evaluate(n => n.scrollIntoView({ block: 'start' }))
    expect(await fit()).toEqual([])
    await screen(page, 'refresh-wide')
    await block.getByRole('button', { name: '比较更早一天' }).press('Enter')
    await expect(grid).toHaveAccessibleName('2026-06-24 七项原数')
    await expect(grid.getByText('本次缺失')).toBeVisible()
    await block.getByRole('checkbox', { name: '只看有差异的日期' }).uncheck()
    await block.getByLabel('对照行情日').selectOption('2026-06-23')
    await expect(grid.getByText('两次都缺')).toBeVisible()
    // A rapid close and reopen must not keep a historical selection.
    await expand.evaluate((el: HTMLElement) => {
      el.click()
      el.click()
    })
    await expect(block.getByLabel('对照行情日')).toHaveValue('2026-06-25')
    await expect(block.getByRole('checkbox')).toBeChecked()
    await expand.press('Enter')
    await expect(block.locator('.wr-body')).toHaveCount(0)
    await expand.press('Enter')
    await expect(grid).toHaveAccessibleName('2026-06-25 七项原数')
    await block.getByText('仅本次 1 日 · 仅上次 1 日').click()
    await expect(block.getByText('仅本次　2026-06-26')).toBeVisible()
    await expect(block.getByText('仅上次　2026-06-18')).toBeVisible()
    await block.getByRole('button', { name: /300123.SZ 本次未返回/ }).click()
    await expect(grid).toHaveCount(0)
    await expect(block).not.toContainText('15590000')
    await block.getByRole('button', { name: /600003.SH 上次未返回/ }).click()
    await expect(grid).toHaveCount(0)
    await block.getByText('核对两次查询的时间与来源').click()
    await expect(block.locator('.wr-origin')).toContainText('没有返回该代码')
    await block.locator('.wr-symbols button').first().press('Enter')
    await expect(grid).toHaveAccessibleName('2026-06-25 七项原数')
    await expect(page.locator('.desktop')).toHaveAttribute('data-right', 'true')
    const held = await holdResize(app, page)
    try {
      await held.resize(460, 832)
      const first = await block.evaluate(n => ({
        center: document.querySelector('#main')!.clientWidth,
        review: n.clientWidth,
        columns: getComputedStyle(document.querySelector('.desktop')!).gridTemplateColumns,
      }))
      expect(first.center, JSON.stringify(first)).toBe(460)
      expect(first.review).toBeGreaterThan(300)
      expect(await fit()).toEqual([])
    } finally {
      await held.release()
    }
    await expect(grid).toHaveAccessibleName('2026-06-25 七项原数')
    await block.evaluate(n => n.scrollIntoView({ block: 'start' }))
    expect(await fit()).toEqual([])
    await screen(page, 'refresh-small')
    expect(await requests(app)).toHaveLength(2)
    await refresh.click()
    await expect(board.getByRole('alert')).toContainText('保留上次结果')
    await expect(expand).toContainText('上两次成功结果')
    await expect(grid).toContainText('15590000.00000001 元')
    await refresh.click()
    await expect(expand).toContainText('可比 2 / 3 只 · 有差异 0 只')
    await expect(grid).toHaveCount(0)
    await expand.click()
    await expect(block.getByRole('button', { name: /300123.SZ 上次未返回/ })).toBeVisible()
    await expect(block.getByRole('checkbox')).toBeDisabled()
    await refresh.click()
    await expect.poll(() => requests(app)).toHaveLength(5)
    await expect(expand).toContainText('上两次成功结果')
    await board.getByRole('button', { name: '取消并清空' }).click()
    await expect(block).toHaveCount(0)
    await expect(board.locator('time')).toHaveCount(0)
    await expect(board).not.toContainText('15590000')
    expect(await storage()).toBe(initial)
    expect(await requests(app)).toHaveLength(5)
  } finally {
    await close()
  }
})

test('首页多股查询保留失败信息与缺行，撤回时清空结果和在途请求', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('pins-guard'))
  try {
    await intercept(app)
    const open = page.getByRole('button', { name: /查看真实行情/ })
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const board = page.getByRole('region', { name: '收藏行情' })
    const button = (name: string) => board.getByRole('button', { name, exact: true })
    const save = async (...codes: string[]) => {
      await open.click()
      for (const code of codes) {
        await panel.getByLabel('沪深股票代码').fill(code)
        await panel.getByRole('button', { name: '收藏代码' }).click()
      }
      await page.keyboard.press('Escape')
      await expect(board).toBeVisible()
    }
    await save('600321', '300123', '600003')
    await button('查询本页 3 只').click()
    await expect(board.getByRole('status')).toContainText('收到 2 / 3 只')
    await expect(button('600003.SH 未返回')).toBeDisabled()
    await expect(board.locator('time')).toHaveCount(2)
    await expect(board).toContainText('行情日不同')
    await button('刷新本页 3 只').click()
    await expect(board.getByRole('alert')).toContainText('保留上次结果')
    await expect(board.getByRole('status')).toContainText('上次结果')
    await button('刷新本页 3 只').click()
    await expect(board.getByRole('alert')).toContainText('日期倒退')
    await expect(board.getByRole('alert')).toHaveAttribute('data-quote-issue', 'page-check')
    await expect(board.locator('time').first()).toHaveText('2026-06-25')
    expect(await requests(app)).toHaveLength(3)
    await save('600001')
    await button('查询本页 4 只').click()
    await expect.poll(() => requests(app)).toHaveLength(4)
    await button('取消并清空').click()
    await expect(board.getByRole('status')).toHaveText('尚无报价')
    await expect(board.locator('time')).toHaveCount(0)
    await button('查询本页 4 只').click()
    await expect.poll(() => requests(app)).toHaveLength(5)
    await page.keyboard.press('Control+Shift+k')
    await expect(board).toHaveCount(0)
    await panel.getByLabel('沪深股票代码').fill('600001')
    await panel.getByRole('button', { name: '移除收藏' }).click()
    await panel.getByLabel('沪深股票代码').fill('600002')
    await panel.getByRole('button', { name: '收藏代码' }).click()
    await page.keyboard.press('Escape')
    await button('查询本页 4 只').click()
    await expect(board.getByRole('alert')).toContainText('过于频繁')
    await expect(board.getByRole('alert')).toHaveAttribute('data-quote-issue', 'limit')
    await expect(board.getByRole('button', { name: /请等 .* 秒/ })).toBeDisabled()
    await button('清空报价').click()
    await expect(board.getByRole('button', { name: /请等 .* 秒/ })).toBeDisabled()
    await expect(board.getByRole('alert')).toHaveCount(0)
    // The shared client refuses the sixth attempt before it reaches the transport.
    expect(await requests(app)).toHaveLength(5)
  } finally {
    await close()
  }
})

test('首页单查只在确认后发送代码，保留缺口，刷新失败只显示上一次', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('first-quote'))
  try {
    await intercept(app)
    await resize(app, page, 1440, 970)
    const form = page.getByRole('region', { name: '首页单查' })
    const field = form.getByRole('textbox', { name: '首页沪深股票代码' })
    const button = form.getByRole('button', { name: '首页查价' })
    await expect(button).toBeDisabled()
    await expect(form).toContainText('ashareapi.com')
    for (const invalid of ['000001.SH', '600667?token=1', '600667 300017', 'sh600667.SH']) {
      await field.fill(invalid)
      await field.press('Enter')
      await expect(field).toHaveAttribute('aria-invalid', 'true')
      await expect(button).toBeDisabled()
    }
    await field.fill('sh600667')
    await expect(form).toContainText('600667.SH')
    await field.press('Shift+Enter')
    await field.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
    await field.dispatchEvent('keydown', { key: 'Enter', repeat: true })
    expect(await requests(app)).toEqual([])
    await screen(page, 'first-quote-entry')
    await field.press('Enter')
    const card = form.getByRole('region', { name: '600667.SH 首页报价' })
    const head = card.getByRole('status')
    await expect(head).toContainText('2026-03-27')
    await expect(head).toContainText('26.25 元')
    await expect(head).toContainText('前价待核')
    await expect(card).toContainText('成交时刻待核')
    const chart = card.getByRole('slider')
    await expect(chart).toHaveAttribute('aria-valuemax', '29')
    await expect(card.locator('figcaption')).toContainText('最新 26.25')
    await screen(page, 'first-quote-wide')
    await chart.press('Home')
    await expect(chart).not.toHaveAttribute('aria-valuetext', /缺 1 个计划/)
    const interval = card.locator('.online-gaps')
    await interval.locator('summary').first().press('Space')
    await expect(interval).toContainText('未返回 2026-03-26')
    await interval.getByRole('button', { name: '定位 2026-03-25 至 2026-03-27' }).press('Enter')
    await expect(chart).toBeFocused()
    await expect(chart).toHaveAttribute('aria-valuenow', '29')
    await expect(chart).toHaveAttribute('aria-valuetext', /与 2026-03-25 之间缺 1 个/)
    await expect(chart.locator('.online-gap')).toHaveCount(1)
    const x = await chart.locator('.online-gap').getAttribute('x1')
    expect(Number(x)).toBeCloseTo(800 - 800 / 29, 5)
    await chart.press('ArrowLeft')
    await expect(chart).toHaveAttribute('aria-valuetext', /^2026-03-25.*与 2026-03-27 之间缺 1 个/)
    await expect(interval).toHaveAttribute('open', '')
    await screen(page, 'bar-gaps-wide')
    await chart.press('Home')
    await expect(chart).toHaveAttribute('aria-valuenow', '1')
    await chart.press('End')
    await expect(chart).toHaveAttribute('aria-valuetext', /^2026-03-27/)
    expect(await requests(app)).toEqual(['https://api.ashareapi.com/v1/quote?code=sh600667'])
    await form.getByRole('button', { name: '手动刷新' }).click()
    await expect(form.getByRole('alert')).toContainText('保留上次结果')
    await expect(form.getByRole('alert')).toHaveAttribute('data-quote-issue', 'before-response')
    await expect(head).toContainText('上次结果')
    await expect(head).toContainText('26.25 元')
    await field.fill('300017')
    await expect(form.getByRole('alert')).toHaveCount(0)
    await expect(card).toHaveCount(0)
    await button.click()
    await expect(form.getByRole('status')).toContainText('11.85 元')
    await expect(form).not.toContainText('26.25')
    await field.press('Escape')
    await expect(field).toHaveValue('')
    await expect(form.getByRole('status')).toHaveCount(0)
    expect(await requests(app)).toHaveLength(3)
  } finally {
    await close()
  }
})

test('首页单查在改码、取消和切换面板时作废，限频跨代码保留', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('first-cancel'))
  try {
    await intercept(app)
    const form = page.getByRole('region', { name: '首页单查' })
    const field = form.getByRole('textbox')
    const pending = form.getByRole('button', { name: '取消并清空' })
    for (let count = 1; count <= 3; count++) {
      await field.fill('600001')
      await field.press('Enter')
      await expect(pending).toBeVisible()
      await field.press('Enter')
      await expect.poll(() => requests(app)).toHaveLength(count)
      if (count === 1) {
        await field.fill('000001')
      } else if (count === 2) {
        await pending.click()
        await expect(field).toBeFocused()
        await expect(field).toHaveValue('')
      } else {
        await field.press('Control+Shift+k')
        await expect(page.getByRole('dialog', { name: '沪深真实行情' })).toBeVisible()
        await expect(page.locator('.first-quote')).toHaveCount(0)
        await page.keyboard.press('Escape')
        await expect(field).toHaveValue('')
      }
      await expect(pending).toHaveCount(0)
      await expect(form.getByRole('alert')).toHaveCount(0)
      await expect(form.getByRole('slider')).toHaveCount(0)
    }
    await field.fill('000001')
    await field.press('Enter')
    await expect(form.getByRole('alert')).toContainText('没有填入价格')
    await expect(form.getByRole('alert')).toHaveAttribute('data-quote-issue', 'service')
    await expect(form).not.toContainText('not logged')
    await field.fill('600002')
    await field.press('Enter')
    const locked = form.getByRole('button', { name: /请等 .* 秒/ })
    await expect(locked).toBeDisabled()
    await form.getByRole('button', { name: '清空单查' }).click()
    await field.fill('300017')
    await field.press('Enter')
    await expect(locked).toBeDisabled()
    await expect(form.getByRole('alert')).toHaveCount(0)
    expect((await requests(app)).map(url => new URL(url).searchParams.get('code'))).toEqual([
      'sh600001',
      'sh600001',
      'sh600001',
      'sz000001',
      'sh600002',
    ])
  } finally {
    await close()
  }
})

test('首页单查放大字也能核对旧缓存，转到详查只带代码，收藏后回到多股', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('first-pin'))
  try {
    await intercept(app)
    const form = page.getByRole('region', { name: '首页单查' })
    const field = form.getByRole('textbox')
    await expect(field).toBeVisible()
    await page.keyboard.press('Control+,')
    await page.getByRole('radio', { name: '深色' }).click()
    await page.getByRole('radio', { name: '130%' }).click()
    await page.keyboard.press('Escape')
    await resize(app, page, 426, 680)
    await field.fill('600000.SH')
    await form.getByRole('button', { name: '首页查价' }).click()
    const card = form.getByRole('region', { name: '600000.SH 首页报价' })
    await expect(card).toContainText('源端旧缓存')
    await expect(card).toContainText('行情源已降级')
    await expect(card.getByRole('status')).toContainText('较前一开市日')
    await expect(card.getByRole('slider')).toHaveAttribute('aria-valuemax', '30')
    expect(await form.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await expect(card.locator('.online-gaps,.online-gap')).toHaveCount(0)
    await screen(page, 'first-quote-dark')
    await card.getByRole('slider').press('ArrowLeft')
    await expect(card.getByRole('slider')).toHaveAttribute('aria-valuenow', '29')
    await form.getByRole('button', { name: '带入代码去详查或收藏' }).click()
    const dialog = page.getByRole('dialog', { name: '沪深真实行情' })
    await expect(dialog.getByLabel('沪深股票代码')).toHaveValue('600000.SH')
    await expect(dialog.getByTestId('online-price')).toHaveCount(0)
    await expect(page.locator('.fq-result')).toHaveCount(0)
    await dialog.getByRole('button', { name: '收藏代码' }).click()
    await page.keyboard.press('Escape')
    await expect(form).toHaveCount(0)
    await expect(page.getByRole('region', { name: '收藏行情' })).toContainText('600000.SH')
    expect(await requests(app)).toEqual(['https://api.ashareapi.com/v1/quote?code=sh600000'])
  } finally {
    await close()
  }
})

test('昨收核对把当日基准、前收和累计因子分开，刷新失败不丢上一次，换股清理', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('day-reference'))
  try {
    await intercept(app)
    await resize(app, page, 1440, 1010)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const field = panel.getByLabel('沪深股票代码')
    const snapshot = () =>
      page.evaluate(() => [JSON.stringify(localStorage), JSON.stringify(sessionStorage)])
    const saved = await snapshot()
    await field.fill('600667')
    await field.press('Enter')
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    await panel.getByRole('radio', { name: '日线互核' }).press('ArrowRight')
    const open = panel.getByRole('radio', { name: '昨收核对' })
    await expect(open).toBeFocused()
    const section = panel.getByRole('region', { name: '昨收参考价核对' })
    await expect(section).toContainText('600667.SH')
    await expect(section).toContainText('文件下载站')
    const day = section.getByRole('combobox', { name: '交易日' })
    const filter = section.getByRole('combobox', { name: '查看范围' })
    const prices = section.locator('.reference-metrics dd')
    const raw = 'https://api.ashareapi.com/v1/quote?code=sh600667'
    const a = '/daily_kline/origin/600667.SH.csv'
    const b = '/adj_factor/stock/600667.SH.csv'
    const ticket = (path: string) => 'https://money-tree.eyunzhu.com' + path + '?response=json'
    const file = (path: string) => 'https://money-tree-data.eyunzhu.com' + path + '?sample=fiction'
    expect(await requests(app)).toEqual([raw])
    await section.getByRole('button', { name: '查询昨收参考价' }).press('Enter')
    await expect(section).toContainText('2 天的昨收参考价与前收不同')
    await expect(day).toHaveValue('2026-03-27')
    await expect(filter).toHaveValue('diff')
    await expect(prices).toHaveText(['25.00', '25.25', '-0.25'])
    await section.locator('.reference-bars summary').press('Enter')
    await expect(section).toContainText('两家四价一致')
    expect(await requests(app)).toEqual([raw, ticket(a), file(a)])
    await section.getByRole('button', { name: '查询累计因子' }).click()
    await expect(section).toContainText('因子换算 · 精确相同')
    await expect(section).toContainText('25.25 × 1 ÷ 1.01')
    await section.scrollIntoViewIfNeeded()
    await screen(page, 'day-origin')
    await section.getByRole('button', { name: '较早' }).click()
    await expect(section).toContainText('因子换算 · 到分后相同')
    await expect(day).toHaveValue('2026-03-26')
    await filter.selectOption('missing')
    await expect(section).toContainText('前一开市日缺少可用原价')
    await day.selectOption('2026-03-23')
    await expect(section).toContainText('缺少涨跌参考价')
    expect(await inspectReferences(section)).toMatchObject({
      eligible: 4,
      different: 2,
      checked: 2,
      reconciled: 2,
      missing: 2,
      aligned: 1,
      mismatch: 2,
      receipts: true,
      separate: true,
    })
    await filter.selectOption('residual')
    await expect(section).toContainText('这个范围没有记录')
    await filter.selectOption('market')
    await expect(section).toContainText('两家四价有差异')
    await section.locator('.reference-context summary').press('Enter')
    await expect(section).toContainText('首例为第 2 行')
    await panel.getByRole('radio', { name: '日 K' }).click()
    await open.click()
    await expect(section).toContainText('25.25 × 1 ÷ 1.01')
    expect(await requests(app)).toEqual([raw, ticket(a), file(a), ticket(b), file(b)])
    await section.getByRole('button', { name: '刷新累计因子' }).click()
    await expect(section.getByRole('alert')).toContainText('发财树 · 服务端出错')
    await expect(section.getByRole('alert')).toContainText('仍显示上次核对')
    await section.getByRole('button', { name: '刷新昨收参考价' }).click()
    await panel.getByRole('button', { name: '取消查询' }).click()
    await expect(section.getByRole('alert')).toContainText('已取消')
    await expect(section).toContainText('精确相同')
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    await field.fill('300750')
    await field.fill('600667')
    await open.click()
    await expect(prices).toHaveCount(0)
    await expect(section).not.toContainText('精确相同')
    expect(await requests(app)).toEqual([
      raw,
      ticket(a),
      file(a),
      ticket(b),
      file(b),
      ticket(b),
      file(b),
      ticket(a),
    ])
    await page.keyboard.press('Escape')
    expect(await snapshot()).toEqual(saved)
  } finally {
    await close()
  }
})

test('昨收核对深色大字窄窗支持切换缺口、核对四价和手动清空', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('day-reference-small'))
  try {
    await intercept(app)
    await demo(page)
    await page.keyboard.press('Control+,')
    await page.getByRole('radio', { name: '深色' }).click()
    await page.getByRole('radio', { name: '130%' }).click()
    await page.keyboard.press('Escape')
    await resize(app, page, 426, 740)
    await page.getByRole('button', { name: '查看真实行情', exact: true }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const field = panel.getByLabel('沪深股票代码')
    await field.fill('600667')
    await field.press('Enter')
    await panel.getByRole('radio', { name: '昨收核对' }).click()
    const section = panel.getByRole('region', { name: '昨收参考价核对' })
    await section.getByRole('button', { name: '查询昨收参考价' }).press('Enter')
    await section.getByRole('button', { name: '查询累计因子' }).press('Enter')
    await expect(section).toContainText('25.25 × 1 ÷ 1.01')
    const fits = async () =>
      expect(
        await panel.locator('.sheet-body').evaluate(el => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1)
    await fits()
    await section.getByRole('button', { name: '较早' }).press('Enter')
    await section.locator('.reference-reading').scrollIntoViewIfNeeded()
    await screen(page, 'day-compact')
    await section.getByRole('combobox', { name: '查看范围' }).selectOption('missing')
    await section.locator('.reference-bars summary').click()
    await section.locator('.reference-context summary').click()
    await expect(section).toContainText('前一开市日缺少可用原价')
    await fits()
    await section.getByRole('button', { name: '清除核对' }).press('Enter')
    await expect(section).not.toContainText('2026-03')
    await expect(section.getByRole('button', { name: '查询累计因子' })).toHaveCount(0)
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    expect(await requests(app)).toHaveLength(5)
  } finally {
    await close()
  }
})

test('盘后分时按原交易日核对，午休、缺行、累计倒退不补值，换日、取消与切换代码不串行', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('minute'))
  try {
    await intercept(app, { archive: true })
    await resize(app, page, 1410, 990)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const field = panel.getByLabel('沪深股票代码')
    const snapshot = () =>
      page.evaluate(() => [JSON.stringify(localStorage), JSON.stringify(sessionStorage)])
    const saved = await snapshot()
    await field.fill('600667')
    await field.press('Enter')
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    await panel.getByRole('radio', { name: '日 K', exact: true }).press('ArrowRight')
    const radio = panel.getByRole('radio', { name: '盘后分时' })
    await expect(radio).toBeChecked()
    const section = panel.getByRole('region', { name: '盘后分时', exact: true })
    expect(await selectArchivedDay(section, '1990-12-19')).toBe(false)
    await expect(section).toContainText('数据来自赢麻了开放平台')
    const select = section.getByRole('combobox', { name: '分时交易日' })
    const day = await select.inputValue()
    const submit = section.getByRole('button', { name: '查询盘后分时' })
    const chart = section.locator('.minute-chart')
    const range = section.getByRole('slider', { name: '查看分钟' })
    const raw = 'https://api.ashareapi.com/v1/quote?code=sh600667'
    const url = 'https://api.winmale.com/v1/analysis/xs/eval'
    expect(await requests(app)).toEqual([raw])
    await submit.press('Enter')
    await expect(section).toContainText('238 / 241 格')
    await expect(section).toContainText('缺 3 · 累计回退 1')
    await expect(section).toContainText('不同 · 最高、最低、金额')
    await expect(section).toContainText('分钟源未回显代码')
    await expect(range).toHaveValue('240')
    await expect(chart).toContainText('1,200,000 股')
    await range.press('Home')
    await expect(chart).toContainText('较前一分钟 · 首条')
    await section.getByRole('button', { name: '午后' }).press('Enter')
    await expect(range).toHaveValue('120')
    await expect(chart).toContainText('较前一分钟 · 午休')
    await expect(chart.locator('.minute-read')).toContainText('修补')
    await range.press('ArrowLeft')
    await expect(chart.locator('.minute-read')).toContainText('11:29')
    await range.fill('122')
    await expect(chart).toContainText('缺少这个分钟')
    await range.press('ArrowRight')
    await expect(chart).toContainText('较前一分钟 · 缺前项')
    await range.fill('180')
    await expect(chart).toContainText('较前一分钟 · 累计回退')
    await chart.locator('svg').hover({ position: { x: 137, y: 65 } })
    await expect(range).not.toHaveValue('180')
    await page.mouse.move(24, 90)
    await section.getByRole('button', { name: '收盘', exact: true }).press('Enter')
    await chart.scrollIntoViewIfNeeded()
    await screen(page, 'minute-desk')
    expect(await inspectMinutes(section)).toEqual({
      aligned: true,
      unconfirmed: true,
      count: 238,
      sampled: 236,
      missing: 3,
      drops: 1,
      match: [1, 2, 2, 1, 1, 2],
      canRead: true,
      problem: false,
      stepped: 5,
    })
    await panel.getByRole('radio', { name: '明细', exact: true }).click()
    await radio.click()
    await expect(select).toHaveValue(day)
    await expect(chart).toBeVisible()
    expect(await requests(app)).toEqual([raw, url])
    const second = await select.locator('option').nth(1).innerText()
    expect(await selectArchivedDay(section, second)).toBe(true)
    await expect(select).toHaveValue(second)
    await expect(chart).toHaveCount(0)
    await submit.press('Enter')
    await expect(section).toContainText('收盘价不同，不绘制分时图')
    await expect(section.locator('tr[data-state="different"]')).toHaveCount(4)
    await expect(chart).toHaveCount(0)
    await select.selectOption({ index: 2 })
    await submit.press('Enter')
    await expect(select).toBeDisabled()
    await panel.getByRole('button', { name: '取消查询' }).press('Enter')
    await expect(section.getByRole('alert')).toContainText('取消')
    await expect(chart).toHaveCount(0)
    await field.fill('000001')
    await expect(section).toHaveCount(0)
    await field.fill('600667')
    await radio.click()
    await expect(submit).toBeEnabled()
    await expect(section.getByRole('alert')).toHaveCount(0)
    expect(await requests(app)).toEqual([raw, url, url, url])
    await page.keyboard.press('Escape')
    expect(await snapshot()).toEqual(saved)
  } finally {
    await close()
  }
})

test('盘后分时深色大字核对明细，清除只移除分钟，保留首页原价', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('minute-small'))
  try {
    await intercept(app, { archive: true })
    await demo(page)
    await page.keyboard.press('Control+,')
    await page.getByRole('radio', { name: '深色' }).click()
    await page.getByRole('radio', { name: '130%' }).click()
    await page.keyboard.press('Escape')
    await resize(app, page, 426, 740)
    await page.getByRole('button', { name: '查看真实行情', exact: true }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const field = panel.getByLabel('沪深股票代码')
    await field.fill('600667')
    await field.press('Enter')
    await panel.getByRole('radio', { name: '盘后分时' }).click()
    const section = panel.getByRole('region', { name: '盘后分时', exact: true })
    await section.getByRole('button', { name: '查询盘后分时' }).press('Enter')
    const fits = async () =>
      expect(
        await panel.locator('.sheet-body').evaluate(el => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1)
    await expect(section).toContainText('238 / 241 格')
    await section.locator('summary').press('Enter')
    await expect(section.locator('table')).toBeVisible()
    await fits()
    await section.locator('summary').press('Enter')
    await section.getByRole('button', { name: '午后' }).press('Enter')
    await page.mouse.move(3, 3)
    await section.locator('.minute-chart').evaluate(el => el.scrollIntoView({ block: 'start' }))
    await fits()
    await screen(page, 'minute-small')
    await section.getByRole('button', { name: '清除分时' }).press('Enter')
    await expect(section.locator('svg')).toHaveCount(0)
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    expect(await requests(app)).toHaveLength(2)
  } finally {
    await close()
  }
})

test('个股快照单独查询后核对原价日线，错码或取消保留旧值，清除不丢日线', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('snapshot'))
  try {
    await intercept(app, { archive: true })
    await resize(app, page, 1410, 990)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const field = panel.getByLabel('沪深股票代码')
    const standalone = panel.getByRole('button', { name: '查询个股快照' })
    const result = panel.getByRole('region', { name: '个股价格与状态' })
    const saved = () =>
      page.evaluate(() => [JSON.stringify(localStorage), JSON.stringify(sessionStorage)])
    const original = await saved()
    await expect(standalone).toHaveCount(0)
    await field.fill('600667')
    await expect(standalone).toBeVisible()
    expect(await requests(app)).toEqual([])
    await standalone.press('Enter')
    await expect(result).toContainText('26.25')
    await expect(result).toContainText('1,200,000')
    await expect(result).toContainText('未标停牌')
    await expect(result).toContainText('标为ST')
    await expect(result).not.toContainText('private')
    await expect(panel.getByTestId('online-price')).toHaveCount(0)
    const source = 'https://api.winmale.com/v1/analysis/xs/eval'
    const raw = 'https://api.ashareapi.com/v1/quote?code=sh600667'
    expect(await requests(app)).toEqual([source])
    await field.press('Enter')
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    expect(await inspectSnapshot(panel, '600667.SH')).toEqual({
      id: true,
      valid: true,
      complete: true,
      historical: true,
      latest: true,
      price: true,
      equal: true,
      sampled: true,
      credit: true,
      bounded: true,
      match: [1, 1, 2],
    })
    await result.locator('summary').press('Enter')
    await expect(result.locator('details')).toHaveAttribute('open', '')
    await snapshotScreen(page, 'stock-snapshot')
    const refresh = panel.getByRole('button', { name: '刷新个股快照' })
    await refresh.click()
    await expect(panel.getByRole('alert')).toContainText('保留上次快照')
    await expect(result).toContainText('26.25')
    await refresh.click()
    const cancel = panel.getByRole('button', { name: '取消查询' })
    await expect(cancel).toBeVisible()
    await expect(field).toBeDisabled()
    await cancel.click()
    await expect(panel.getByRole('alert')).toContainText('已取消')
    await expect(result).toContainText('26.25')
    await panel.getByRole('button', { name: '清除快照' }).click()
    await expect(result).toHaveCount(0)
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    expect(await requests(app)).toEqual([source, raw, source, source])
    expect(await saved()).toEqual(original)
  } finally {
    await close()
  }
})

test('个股快照深色大字在日线失败后仍能手查，换股不留状态', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('snapshot-small'))
  try {
    await intercept(app, { archive: true, failFirst: true })
    await demo(page)
    await page.keyboard.press('Control+,')
    await page.getByRole('radio', { name: '深色' }).click()
    await page.getByRole('radio', { name: '130%' }).click()
    await page.keyboard.press('Escape')
    await resize(app, page, 426, 740)
    await page.getByRole('button', { name: '查看真实行情', exact: true }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const field = panel.getByLabel('沪深股票代码')
    await field.fill('600667')
    await field.press('Enter')
    await expect(panel.getByRole('alert')).toContainText('服务端出错')
    expect((await requests(app)).length).toBe(1)
    await panel.getByRole('button', { name: '查询个股快照' }).press('Enter')
    const result = panel.getByRole('region', { name: '个股价格与状态' })
    await expect(result).toContainText('26.25')
    await expect(result).toContainText('采样时刻未核实')
    await expect(panel.getByTestId('online-price')).toHaveCount(0)
    await expect(panel.getByRole('alert')).toContainText('服务端出错')
    await result.evaluate(el => el.scrollIntoView({ block: 'start' }))
    expect(
      await panel.locator('.sheet-body').evaluate(el => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1)
    await snapshotScreen(page, 'snapshot-small')
    await field.fill('000001')
    await expect(result).toHaveCount(0)
    await expect(panel.getByRole('alert')).toHaveCount(0)
    expect((await requests(app)).length).toBe(2)
  } finally {
    await close()
  }
})

async function snapshotScreen(page: import('@playwright/test').Page, name: string) {
  // Prevent a fictional ST/suspension marker from being mistaken for a live flag
  // when the documentation image is viewed outside the repository.
  if (!process.env.GUANCHAO_SHOTS) return
  const box = page.locator('.stock-stamps')
  await box.evaluate(el => {
    const label = document.createElement('b')
    label.textContent = '人工样例'
    label.className = 'online-badge'
    el.prepend(label)
  })
  try {
    await screen(page, name)
  } finally {
    await box
      .locator('b')
      .first()
      .evaluate(el => el.remove())
  }
}

test('沪深收盘表只发日期，筛选收藏、首末页和已有日线在本机复核', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('market-table'))
  try {
    await intercept(app)
    await resize(app, page, 1480, 1060)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: /沪深真实行情/ })
    const code = panel.getByLabel('沪深股票代码')
    await code.fill('300017')
    await panel.getByRole('button', { name: '收藏代码', exact: true }).click()
    await code.fill('600667')
    await panel.getByRole('button', { name: '收藏代码', exact: true }).click()
    await code.press('Enter')
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    const saved = () => page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
    const before = await saved()
    const open = panel.getByRole('button', { name: '沪深收盘表', exact: true })
    await open.press('Enter')
    const sheet = page.getByRole('dialog', { name: '沪深收盘表', exact: true })
    const date = sheet.getByLabel('收盘日期')
    const btn = (name: string) => sheet.getByRole('button', { name, exact: true })
    const input = sheet.getByLabel('表内查找')
    const scope = sheet.getByLabel('查看范围')
    const chosen = sheet.getByRole('region', { name: '单行核对' })
    const list = sheet.locator('button.table-row')
    await date.fill('2026-03-28')
    await expect(btn('查询收盘表')).toBeDisabled()
    await date.fill('2026-03-27')
    expect(await requests(app)).toHaveLength(1)
    await btn('查询收盘表').press('Enter')
    await expect(sheet.locator('.table-stamp')).toContainText(
      '已读 35 行 · 范围外 1 · 价格异常 1 · 量额异常 1',
    )
    await expect(sheet.locator('.table-tally')).toContainText('匹配 32 / 32 条')
    await expect(chosen).toContainText('600667.SH')
    await expect(chosen.locator('.table-mark')).toHaveText([
      '日线相同',
      '日线相同',
      '日线相同',
      '日线相同',
      '日线相同',
      '日线不同',
    ])
    await expect(chosen).toContainText('1,200,000')
    await expect(chosen).toContainText('31,604,900.00')
    await expect(sheet).not.toContainText('fiction')
    await screen(page, 'table-day')
    expect(await inspectTable(sheet, '600667.SH', '2026-03-27')).toMatchObject({
      total: 35,
      outside: 1,
      badPrice: 1,
      badActivity: 1,
      sh: { match: 16, rows: 32 },
      sz: { match: 16, rows: 32 },
      pinned: 1,
      selected: true,
      valid: true,
      activity: true,
      dated: true,
      match: [0, 0, 0, 0, 0, 1],
    })
    await btn('重置筛选').click()
    await scope.selectOption('pinned')
    await expect(sheet).toContainText('本表未见 300017.SZ')
    await expect(list).toHaveCount(1)
    await btn('重置筛选').click()
    await btn('首页').click()
    await expect(chosen).toContainText('000002.SZ')
    await expect(chosen).toContainText('待核')
    await expect(list).toHaveCount(8)
    await btn('末页').click()
    await expect(sheet).toContainText('第 4 / 4 页')
    await btn('上一页').click()
    await expect(sheet).toContainText('第 3 / 4 页')
    await scope.selectOption('SH')
    await expect(sheet.locator('.table-tally')).toContainText('匹配 16 / 32 条')
    await sheet.getByRole('combobox', { name: '排序', exact: true }).selectOption('declines')
    await expect(list.first()).toContainText('−5.00%')
    await list.first().press('ArrowDown')
    await expect(list.nth(1)).toHaveAttribute('aria-pressed', 'true')
    await input.fill('SH600667')
    await expect(chosen).toContainText('600667.SH')
    await expect(list).toHaveCount(1)
    await input.fill('000002')
    await expect(sheet).toContainText('没有匹配记录')
    await expect(chosen).toHaveCount(0)
    await scope.selectOption('SZ')
    await expect(chosen).toContainText('000002.SZ')
    await btn('只带代码回单股').press('Enter')
    await expect(sheet).toHaveCount(0)
    await expect(code).toHaveValue('000002.SZ')
    await expect(code).toBeFocused()
    await open.click()
    await expect(sheet.locator('.table-list')).toHaveCount(0)
    expect(await requests(app)).toEqual([
      'https://api.ashareapi.com/v1/quote?code=sh600667',
      'https://money-tree.eyunzhu.com/daily_kline/date/20260327.csv?response=json',
      'https://money-tree-data.eyunzhu.com/daily_kline/date/20260327.csv?sample=fiction',
    ])
    expect(await saved()).toEqual(before)
  } finally {
    await close()
  }
})

test('沪深收盘表深色大字窄窗可取消和清除，换日后拒绝先前文件', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('table-small'))
  try {
    await intercept(app)
    await demo(page)
    await page.keyboard.press('Control+,')
    await page.getByRole('radio', { name: '深色' }).click()
    await page.getByRole('radio', { name: '130%' }).click()
    await page.keyboard.press('Escape')
    await resize(app, page, 426, 760)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const entry = page
      .getByRole('dialog', { name: /沪深真实行情/ })
      .getByRole('button', { name: '沪深收盘表', exact: true })
    await entry.click()
    const sheet = page.getByRole('dialog', { name: '沪深收盘表', exact: true })
    const stamp = sheet.locator('.table-stamp')
    const date = sheet.getByLabel('收盘日期')
    const fits = async () =>
      expect(
        await sheet.evaluate(n =>
          Array.from(
            n.querySelectorAll(
              '.sheet-body,.table-tools,.table-row,.table-selected,.table-filters,.table-page',
            ),
          )
            .filter(v => v.scrollWidth > v.clientWidth + 1)
            .map(v => v.className),
        ),
      ).toEqual([])
    const btn = (name: string) => sheet.getByRole('button', { name, exact: true })
    await date.fill('2026-03-27')
    await btn('查询收盘表').click()
    await expect(stamp).toContainText('2026-03-27')
    await sheet.getByLabel('表内查找').fill('600667')
    await expect(sheet.locator('.table-selected')).toContainText('+5.00%')
    await sheet.locator('.table-selected').evaluate(e => e.scrollIntoView({ block: 'center' }))
    await fits()
    await screen(page, 'table-compact')
    await btn('手动刷新收盘表').click()
    await btn('取消查询').click()
    await expect(stamp).toContainText('上次结果')
    await expect(sheet.getByRole('alert')).toContainText('已取消')
    await date.fill('2026-03-26')
    await expect(stamp).toHaveCount(0)
    await expect(sheet.locator('.table-values')).toHaveCount(0)
    await btn('查询收盘表').click()
    await expect(sheet.getByRole('alert')).toContainText('未通过检查')
    await expect(stamp).toHaveCount(0)
    await btn('清除收盘表').press('Enter')
    await expect(date).toBeFocused()
    await expect(sheet.getByRole('alert')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
    await entry.press('Enter')
    await expect(sheet.locator('.table-row')).toHaveCount(0)
    expect(await requests(app)).toHaveLength(5)
  } finally {
    await close()
  }
})

test('量额差异按日换算去尾与舍入，独立复算差额和汇总，筛选不改原价范围', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('precision-history'))
  try {
    await intercept(app)
    await resize(app, page, 1440, 1060)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const input = panel.getByLabel('沪深股票代码')
    await input.fill('600667')
    await input.press('Enter')
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    await panel.getByRole('radio', { name: '昨收核对' }).click()
    const section = panel.getByRole('region', { name: '昨收参考价核对' })
    const area = section.locator('details.precision')
    await expect(area).toHaveCount(0)
    await section.getByRole('button', { name: '查询昨收参考价' }).click()
    await expect(area.locator('summary')).toHaveText('量额差异 · 3 个共同日')
    const first = await requests(app)
    expect(first).toHaveLength(3)
    const obs = await inspectPrecision(section, 3, 1)
    expect(obs.volume).toMatchObject({ higher: 2, both: 1, cut: 1, missing: 1, comparable: 2 })
    expect(obs.amount).toMatchObject({ lower: 1, higher: 1, round: 1, neither: 1, zero: 1, large: 1 })
    await area.locator('summary').press('Enter')
    const selected = area.getByRole('combobox', { name: '量额日期' })
    const choose = area.getByRole('combobox', { name: '量额筛选' })
    const original = section.getByRole('combobox', { name: '交易日' })
    const diff = area.getByRole('article', { name: '量额差额' })
    await expect(diff.locator('.precision-delta')).toHaveText(['+48 股', '−0.32 元'])
    await expect(diff).toContainText('31,604.99968 千元')
    await expect(diff).toContainText('仅四舍五入吻合')
    await expect(area).toContainText('不含盘后成交')
    await area.evaluate(el => el.scrollIntoView({ block: 'center' }))
    await screen(page, 'precision-history')
    await area.getByRole('button', { name: '后一条' }).click()
    await expect(selected).toHaveValue('2026-03-25')
    await expect(diff.locator('.precision-delta')).toHaveText(['+80 股', '+500.00 元'])
    await expect(diff).toContainText('仅去尾吻合')
    await expect(original).toHaveValue('2026-03-27')
    await choose.selectOption('apart')
    await expect(selected.locator('option')).toHaveCount(1)
    await expect(diff).toContainText('两种取整均不吻合')
    await choose.selectOption('missing')
    await expect(diff).toContainText('缺项，未试算')
    await expect(diff).toContainText('含零，未试算')
    await expect(diff.locator('.precision-delta')).toHaveText(['差额待核', '差额待核'])
    await choose.selectOption('outside')
    await expect(selected).toHaveValue('2026-03-25')
    await choose.selectOption('different')
    await expect(selected.locator('option')).toHaveCount(2)
    await expect(area).toContainText('共同 3 天')
    await expect(selected).toHaveValue('2026-03-27')
    expect(await requests(app)).toEqual(first)
    await section.getByRole('button', { name: '清除核对' }).click()
    await expect(area).toHaveCount(0)
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
  } finally {
    await close()
  }
})

test('量额差异在深色大字收盘表复查手与千元，切换代码、日期或清除不留数字', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('precision-row'))
  try {
    await intercept(app)
    await demo(page)
    await page.keyboard.press('Control+,')
    await page.getByRole('radio', { name: '深色' }).click()
    await page.getByRole('radio', { name: '130%' }).click()
    await page.keyboard.press('Escape')
    await resize(app, page, 426, 820)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const field = panel.getByLabel('沪深股票代码')
    await field.fill('600667')
    await field.press('Enter')
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    await panel.getByRole('button', { name: '沪深收盘表', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: '沪深收盘表', exact: true })
    await sheet.getByLabel('收盘日期').fill('2026-03-27')
    await sheet.getByRole('button', { name: '查询收盘表' }).click()
    const search = sheet.getByLabel('表内查找')
    await search.fill('600667')
    const detail = sheet.locator('.table-selected details.precision')
    await detail.locator('summary').press('Enter')
    await expect(detail.locator('.precision-delta')).toHaveText(['0 股', '−100.00 元'])
    await expect(detail).toContainText('换算后相同')
    await expect(detail).toContainText('两种取整均不吻合')
    await expect(detail).toContainText('31,604.9 千元')
    await expect(detail).toContainText('A股数据 · 区间内，发财树 · 区间内')
    await detail.locator('.precision-day').evaluate(el => el.scrollIntoView({ block: 'center' }))
    await screen(page, 'precision-table')
    expect(
      await detail.evaluate(el =>
        [el, ...el.querySelectorAll('*')]
          .filter(n => n.clientWidth > 0 && n.scrollWidth > n.clientWidth + 1)
          .map(n => n.className),
      ),
    ).toEqual([])
    await search.fill('000002')
    await expect(detail).toHaveCount(0)
    await search.fill('600667')
    await expect(detail.locator('.precision-card').first()).toBeHidden()
    await detail.locator('summary').press('Enter')
    await sheet.getByLabel('收盘日期').fill('2026-03-26')
    await expect(detail).toHaveCount(0)
    expect(await requests(app)).toHaveLength(3)
  } finally {
    await close()
  }
})

test('首页快照可先独立查，日线失败不自动换源，两边可单清和保留', smoke, async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('first-snapshot'))
  try {
    await intercept(app, { archive: true, failFirst: true })
    await resize(app, page, 1420, 1010)
    const form = page.getByRole('region', { name: '首页单查' })
    const field = form.getByRole('textbox')
    const action = (name: string) => form.getByRole('button', { name, exact: true })
    const snap = form.getByRole('region', { name: '首页单只快照' })
    const result = snap.getByRole('region', { name: '个股价格与状态' })
    const daily = form.getByRole('region', { name: '600667.SH 首页报价' })
    const storage = () =>
      page.evaluate(() => [JSON.stringify(localStorage), JSON.stringify(sessionStorage)])
    await expect(field).toBeVisible()
    const saved = await storage()
    await expect(snap).toHaveCount(0)
    await field.fill('600667?token=bad')
    await expect(snap).toHaveCount(0)
    await field.fill('sh600667')
    await field.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
    await expect(snap).toContainText('api.winmale.com 发送 600667')
    expect(await requests(app)).toEqual([])
    const raw = 'https://api.ashareapi.com/v1/quote?code=sh600667'
    const source = 'https://api.winmale.com/v1/analysis/xs/eval'
    await field.press('Enter')
    await expect(form.getByRole('alert')).toContainText('没有填入价格')
    expect(await requests(app)).toEqual([raw])
    await action('查询个股快照').press('Enter')
    await expect(result).toContainText('26.25')
    await expect(result).toContainText('数据来自赢麻了开放平台')
    await expect(result).toContainText('历史快照')
    await expect(result).not.toContainText('private')
    await expect(daily).toHaveCount(0)
    await expect(form.getByRole('alert')).toContainText('没有填入价格')
    expect(await requests(app)).toEqual([raw, source])
    await action('首页查价').press('Enter')
    await expect(daily).toBeVisible()
    expect(await inspectSnapshot(form, '600667.SH')).toMatchObject({
      latest: true,
      equal: true,
      match: [1, 1, 2],
    })
    await expect(form.getByRole('alert')).toHaveCount(0)
    await expect(snap).toContainText('日线不同')
    await form.evaluate(e => e.scrollIntoView({ block: 'start' }))
    await screen(page, 'first-snapshot')
    await action('只清日线').click()
    await expect(daily).toHaveCount(0)
    await expect(result).toContainText('26.25')
    await expect(snap.locator('.stock-check')).toHaveCount(0)
    await action('刷新个股快照').press('Enter')
    await expect(snap.getByRole('alert')).toContainText('保留上次快照')
    await expect(result).toContainText('26.25')
    await action('刷新个股快照').click()
    await expect(action('取消并清除快照')).toBeVisible()
    await expect(action('首页查价')).toBeDisabled()
    await field.press('Enter')
    await action('取消并清除快照').click()
    await expect(result).toHaveCount(0)
    await expect(snap.getByRole('alert')).toHaveCount(0)
    await expect(field).toHaveValue('sh600667')
    expect(await requests(app)).toEqual([raw, source, raw, source, source])
    expect(await storage()).toEqual(saved)
  } finally {
    await close()
  }
})

test('首页快照改码与关闭作废，另一查询入口共享冷却', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('first-switch'))
  try {
    await intercept(app, { archive: true })
    const form = page.getByRole('region', { name: '首页单查' })
    const field = form.getByRole('textbox')
    const run = (name: string) => form.getByRole('button', { name, exact: true })
    const result = form.locator('.stock-snapshot')
    await field.fill('600667')
    await run('查询个股快照').click()
    await expect(result).toContainText('600667.SH')
    await field.fill('300017')
    await expect(result).toHaveCount(0)
    await field.fill('600667')
    await run('查询个股快照').click()
    await expect(form.getByRole('alert')).toContainText('没有填入快照')
    await run('查询个股快照').click()
    await expect(run('取消并清除快照')).toBeVisible()
    await expect.poll(() => requests(app)).toHaveLength(3)
    await field.fill('300017')
    await expect(run('查询个股快照')).toBeEnabled()
    await expect(form.getByRole('alert')).toHaveCount(0)
    await expect(form).not.toContainText('26.25')
    await field.fill('600667')
    await run('查询个股快照').click()
    await expect(result).toContainText('26.25')
    await run('带入代码去详查或收藏').press('Enter')
    const dialog = page.getByRole('dialog', { name: '沪深真实行情' })
    await expect(dialog.getByLabel('沪深股票代码')).toHaveValue('600667.SH')
    await expect(dialog.locator('.stock-snapshot')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(field).toHaveValue('')
    await field.fill('600002')
    await run('查询个股快照').click()
    await expect(form.getByRole('button', { name: /请等 .* 秒/ })).toBeDisabled()
    await field.fill('300017')
    await expect(run('查询个股快照')).toBeDisabled()
    await field.press('Enter')
    await expect(form.getByRole('button', { name: /请等 .* 秒/ })).toBeDisabled()
    expect(await requests(app)).toHaveLength(5)
  } finally {
    await close()
  }
})

test('首页快照在收藏单项核对价量额，大字窄窗收起只移除快照', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('pin-snapshot'))
  try {
    await intercept(app, { archive: true })
    const open = page.getByRole('button', { name: /查看真实行情/ })
    await expect(open).toBeVisible()
    await page.keyboard.press('Control+,')
    await page.getByRole('radio', { name: '深色' }).click()
    await page.getByRole('radio', { name: '130%' }).click()
    await page.keyboard.press('Escape')
    await resize(app, page, 426, 740)
    await open.press('Enter')
    const modal = page.getByRole('dialog', { name: '沪深真实行情' })
    await modal.getByLabel('沪深股票代码').fill('600667')
    await modal.getByRole('button', { name: '收藏代码' }).click()
    await expect(modal.getByRole('button', { name: '移除收藏' })).toBeVisible()
    await page.keyboard.press('Escape')
    const board = page.getByRole('region', { name: '收藏行情' })
    const action = (name: string) => board.getByRole('button', { name, exact: true })
    const fold = board.locator('.pin-snapshot > summary')
    await fold.press('Enter')
    const result = board.locator('.stock-snapshot')
    await expect(board.locator('.hs-hint')).toContainText('600667')
    expect(await requests(app)).toEqual([])
    await action('查询个股快照').press('Enter')
    await expect(result).toContainText('本页日线尚无这只股票')
    await expect(board.locator('.wd-price b')).toHaveText('—')
    await action('查询本页 1 只').click()
    await expect(board.locator('.wd-price b')).toHaveText('26.25 元')
    expect(await inspectSnapshot(board, '600667.SH')).toMatchObject({
      id: true,
      latest: true,
      equal: true,
      match: [1, 1, 2],
    })
    await result.evaluate(n => n.scrollIntoView({ block: 'start' }))
    expect(await board.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await screen(page, 'pin-snapshot')
    await fold.press('Enter')
    await expect(result).toHaveCount(0)
    await fold.press('Enter')
    await expect(board.locator('.wd-price b')).toHaveText('26.25 元')
    await expect(result).toHaveCount(0)
    await action('清空报价').press('Space')
    await expect(board.locator('.wd-price b')).toHaveText('—')
    expect(await requests(app)).toHaveLength(2)
  } finally {
    await close()
  }
})

test('首页快照只发收藏中选定的一只，切页不补缺行，清空不会改收藏', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('pin-pick'))
  try {
    await intercept(app, { archive: true })
    const open = page.getByRole('button', { name: /查看真实行情/ })
    await open.click()
    const modal = page.getByRole('dialog', { name: '沪深真实行情' })
    for (const code of ['600667', '300017', '600321', '300123', '600322', '600000']) {
      await modal.getByLabel('沪深股票代码').fill(code)
      await modal.getByRole('button', { name: '收藏代码' }).click()
    }
    await page.keyboard.press('Escape')
    const board = page.getByRole('region', { name: '收藏行情' })
    const action = (name: string) => board.getByRole('button', { name, exact: true })
    const fold = board.locator('.pin-snapshot > summary')
    const pick = board.getByRole('combobox', { name: '快照代码' })
    const result = board.locator('.stock-snapshot')
    await fold.press('Enter')
    await expect(action('查询个股快照')).toBeDisabled()
    await expect(pick.locator('option')).toHaveCount(6)
    await pick.selectOption('300017.SZ')
    await pick.selectOption('600667.SH')
    expect(await requests(app)).toEqual([])
    await action('查询个股快照').click()
    await expect(result).toContainText('600667.SH')
    await action('查询本页 5 只').click()
    await expect(board.getByRole('status')).toContainText('收到 1 / 5 只')
    await expect(result).toContainText('日线相同')
    await expect(action('300017.SZ 未返回')).toBeDisabled()
    await pick.selectOption('300017.SZ')
    await expect(result).toHaveCount(0)
    await expect(board.locator('.wd-price b').first()).toHaveText('26.25 元')
    await action('下一页收藏').press('Enter')
    await expect(pick).toHaveCount(0)
    await fold.press('Enter')
    await expect(board.locator('.hs-hint')).toContainText('600000')
    await action('上一页收藏').press('Enter')
    await fold.press('Enter')
    await expect(pick).toHaveValue('')
    await expect(result).toHaveCount(0)
    await action('清空报价').click()
    await expect(board.locator('li')).toHaveCount(5)
    await expect(board.locator('.wd-price b').first()).toHaveText('—')
    expect(await requests(app)).toEqual([
      'https://api.winmale.com/v1/analysis/xs/eval',
      'https://api.ashareapi.com/v1/quote?code=sh600667,sz300017,sh600321,sz300123,sh600322',
    ])
  } finally {
    await close()
  }
})

test('两日涨跌对照只发两次日期，十六格、两地与参考价试算分别核对', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('shift-full'))
  try {
    await intercept(app, { shift: true })
    await resize(app, page, 1460, 1050)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: /沪深真实行情/ })
    const code = panel.getByLabel('沪深股票代码')
    for (const name of ['300017', '600667']) {
      await code.fill(name)
      await panel.getByRole('button', { name: '收藏代码', exact: true }).click()
    }
    const state = () => page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
    const baseline = await state()
    await panel.getByRole('button', { name: '沪深收盘表', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: '沪深收盘表', exact: true })
    const date = sheet.getByLabel('收盘日期')
    const button = (name: string) => sheet.getByRole('button', { name, exact: true })
    await date.fill('2026-03-27')
    await button('查询收盘表').press('Enter')
    const prior = button('另查前日 2026-03-26')
    await expect(prior).toBeEnabled()
    expect(await requests(app)).toHaveLength(2)
    await prior.press('Enter')
    const grid = sheet.getByRole('region', { name: '两日涨跌对照' })
    await expect(grid).toBeVisible()
    const result = await inspectShift(sheet, '2026-03-26', '2026-03-27')
    expect(result).toMatchObject({
      origin: [
        [42, 0, 0, 0, 42],
        [35, 1, 1, 1, 32],
      ],
      all: { shared: 28, onlyBefore: 14, onlyAfter: 4, missing: 1 },
    })
    const cells = grid.locator('.shift-panes td button')
    await expect(cells).toHaveCount(16)
    for (const [i, n] of result.all.matrix.flat().entries()) {
      const cell = cells.nth(i)
      if (!n) {
        await expect(cell).toBeDisabled()
        continue
      }
      await cell.press('Enter')
      await expect(sheet.locator('.table-tally strong')).toHaveText('匹配 ' + n + ' / 32 条')
      await expect(sheet.locator('button.table-row')).toHaveCount(Math.min(8, n))
      await expect(cell).toHaveAttribute('aria-pressed', 'true')
      await expect(grid.locator('.shift-count[aria-pressed="true"]')).toHaveCount(1)
      await cell.press('Enter')
    }
    await grid.locator('[data-group="down-up"]').press('Enter')
    await sheet.getByLabel('排序').selectOption('gains')
    await expect(grid.getByRole('status')).toContainText('下跌 → 上涨')
    await sheet.locator('.sheet-body').evaluate(el => (el.scrollTop = 0))
    await screen(page, 'shift-desk')
    await button('取消分组').click()
    await grid.locator('.shift-absent summary').press('Enter')
    await expect(grid.locator('.shift-codes span')).toHaveCount(12)
    await button('后一组代码').click()
    await expect(grid.locator('.shift-codes span')).toHaveCount(2)
    await button('前一组代码').click()
    await sheet.getByLabel('查看范围').selectOption('pinned')
    await expect(grid).toContainText('仅前日 1 只')
    await expect(grid.locator('.shift-codes')).toContainText('300017.SZ')
    await expect(grid.locator('[data-group="redirected"] b')).toHaveText('1')
    await grid.locator('[data-group="redirected"]').press('Enter')
    await expect(sheet.locator('.shift-compare')).toContainText('前日收盘 26.50 元')
    await expect(sheet.locator('.shift-compare')).toContainText('变为下跌')
    await expect(sheet.locator('.table-selected')).toContainText('+5.00%')
    await button('重置筛选').click()
    await expect(grid.locator('[aria-pressed="true"]')).toHaveCount(0)
    await grid.locator('[data-group="onlyAfter"]').click()
    await expect(sheet.locator('.shift-compare')).toContainText('前日表未见')
    await sheet.getByLabel('表内查找').fill('000002')
    await expect(sheet.locator('.shift-compare')).toContainText('当日缺参考')
    await sheet.getByLabel('表内查找').fill('300017')
    await expect(grid).toContainText('仅前日 1 只')
    await expect(sheet.locator('button.table-row')).toHaveCount(0)
    await sheet.getByLabel('表内查找').fill('600667')
    await button('只带代码回单股').click()
    await expect(sheet).toHaveCount(0)
    await expect(code).toHaveValue(/600667/)
    await expect(panel.getByTestId('online-price')).toHaveCount(0)
    expect(await state()).toBe(baseline)
    expect(await requests(app)).toEqual(
      ['20260327', '20260326'].flatMap(d => [
        'https://money-tree.eyunzhu.com/daily_kline/date/' + d + '.csv?response=json',
        'https://money-tree-data.eyunzhu.com/daily_kline/date/' + d + '.csv?sample=fiction',
      ]),
    )
  } finally {
    await close()
  }
})

test('两日涨跌对照深色大字窄窗可撤销、清除、切日和重新查询', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('shift-small'))
  try {
    await intercept(app, { shift: true })
    await demo(page)
    await page.keyboard.press('Control+,')
    await page.getByRole('radio', { name: '深色' }).click()
    await page.getByRole('radio', { name: '130%' }).click()
    await page.keyboard.press('Escape')
    await resize(app, page, 426, 760)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    await page
      .getByRole('dialog', { name: /沪深真实行情/ })
      .getByRole('button', { name: '沪深收盘表', exact: true })
      .click()
    const sheet = page.getByRole('dialog', { name: '沪深收盘表', exact: true })
    const date = sheet.getByLabel('收盘日期')
    const button = (name: string) => sheet.getByRole('button', { name, exact: true })
    const grid = sheet.locator('.shift-grid')
    await date.fill('2026-03-27')
    await button('查询收盘表').press('Enter')
    const prior = button('另查前日 2026-03-26')
    await prior.press('Enter')
    await expect(grid).toBeVisible()
    await grid.locator('[data-group="changed"]').press('Enter')
    await grid.evaluate(el => el.scrollIntoView({ block: 'start' }))
    await screen(page, 'shift-small')
    await grid.locator('summary').last().press('Enter')
    await grid.locator('.shift-absent summary').press('Enter')
    expect(
      await sheet.evaluate(el =>
        Array.from(
          el.querySelectorAll(
            '.sheet-body,.shift-panes,.shift-grid,.shift-stamp,.shift-count,.shift-ref,table,td,.shift-codes,.shift-compare',
          ),
        )
          .filter(v => v.scrollWidth > v.clientWidth + 1)
          .map(v => v.className),
      ),
    ).toEqual([])
    await button('清除前日对照').press('Enter')
    await expect(grid).toHaveCount(0)
    await expect(sheet.locator('.shift-compare')).toHaveCount(0)
    await expect(sheet.locator('.table-tally strong')).toHaveText('匹配 32 / 32 条')
    await prior.press('Enter')
    await expect(button('正在核对前日…')).toBeDisabled()
    await button('取消查询').click()
    await expect(sheet.getByRole('alert')).toContainText('已取消')
    await expect(grid).toHaveCount(0)
    await prior.press('Enter')
    await expect(grid).toBeVisible()
    await button('手动刷新收盘表').press('Enter')
    await expect(button('清除前日对照')).toBeDisabled()
    await date.fill('2026-03-26')
    await expect(sheet.locator('.shift-grid,.table-stamp,.table-tally,.table-selected')).toHaveCount(0)
    await page.keyboard.press('Escape')
    expect(await requests(app)).toHaveLength(8)
  } finally {
    await close()
  }
})

test('两日涨跌对照拒绝日期错误的前日回包，保留原表，清空后不见旧日', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('shift-error'))
  try {
    await intercept(app)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const open = page
      .getByRole('dialog', { name: /沪深真实行情/ })
      .getByRole('button', { name: '沪深收盘表', exact: true })
    await open.click()
    const sheet = page.getByRole('dialog', { name: '沪深收盘表', exact: true })
    const date = sheet.getByLabel('收盘日期')
    const button = (name: string) => sheet.getByRole('button', { name, exact: true })
    await date.fill('2026-03-27')
    await button('查询收盘表').click()
    await sheet.getByLabel('表内查找').fill('600667')
    await button('另查前日 2026-03-26').press('Enter')
    await expect(sheet.getByRole('alert')).toContainText('前日收盘表')
    await expect(sheet.locator('.table-selected')).toContainText('600667.SH')
    await expect(sheet.locator('.shift-grid')).toHaveCount(0)
    await button('清除收盘表').press('Enter')
    await expect(date).toBeFocused()
    await expect(sheet.locator('.shift-control,.table-tally,.table-selected')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await open.click()
    await expect(sheet.locator('.shift-control,.table-stamp,.shift-grid')).toHaveCount(0)
    expect(await requests(app)).toHaveLength(4)
  } finally {
    await close()
  }
})

test('两日涨跌对照查到前日也不掩盖当日取消，再刷新成功清除组合', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('shift-stale'))
  try {
    await intercept(app, { shift: true })
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    await page
      .getByRole('dialog', { name: /沪深真实行情/ })
      .getByRole('button', { name: '沪深收盘表', exact: true })
      .click()
    const sheet = page.getByRole('dialog', { name: '沪深收盘表', exact: true })
    const button = (name: string) => sheet.getByRole('button', { name, exact: true })
    const stamp = sheet.locator('.table-stamp strong')
    await sheet.getByLabel('收盘日期').fill('2026-03-27')
    await button('查询收盘表').press('Enter')
    await button('手动刷新收盘表').press('Enter')
    await button('取消查询').click()
    await expect(stamp).toContainText('上次结果')
    await button('另查前日 2026-03-26').press('Enter')
    await expect(sheet.locator('.shift-grid')).toBeVisible()
    await expect(sheet.getByRole('alert')).toContainText('已取消查询。 保留上次结果。')
    await expect(stamp).toContainText('上次结果')
    await sheet.locator('[data-group="down-up"]').click()
    await button('手动刷新收盘表').press('Enter')
    await expect(stamp).toContainText('历史收盘')
    await expect(sheet.locator('.shift-grid,.shift-compare,[role=alert]')).toHaveCount(0)
    await expect(sheet.locator('.table-tally strong')).toHaveText('匹配 32 / 32 条')
    expect(await requests(app)).toHaveLength(7)
  } finally {
    await close()
  }
})

async function openSessionFactors(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: /查看真实行情/ }).click()
  await page
    .getByRole('dialog', { name: /沪深真实行情/ })
    .getByRole('button', { name: '沪深收盘表', exact: true })
    .press('Enter')
  const sheet = page.getByRole('dialog', { name: '沪深收盘表', exact: true })
  const date = sheet.getByLabel('收盘日期')
  const button = (name: string) => sheet.getByRole('button', { name, exact: true })
  await date.fill('2026-03-27')
  await button('查询收盘表').press('Enter')
  await expect(sheet.locator('.factor-grid')).toHaveCount(0)
  await button('另查前日 2026-03-26').press('Enter')
  const grid = sheet.getByRole('region', { name: '两日因子核对' })
  await expect(grid).toBeVisible()
  const first = button('查当日因子 2026-03-27')
  const next = button('另查前日因子 2026-03-26')
  const selected = sheet.locator('.factor-line')
  return { sheet, grid, date, button, first, next, selected }
}

test('两日因子核对按顺序只查四个日期文件，点选分组不重算原始参考', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('factors'))
  try {
    await intercept(app, { shift: true })
    await resize(app, page, 1500, 1060)
    const storage = () => page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
    const saved = await storage()
    const { sheet, grid, button, first, next, selected } = await openSessionFactors(page)
    expect(await requests(app)).toHaveLength(4)
    await first.press('Enter')
    await expect(next).toBeVisible()
    await expect(grid).toContainText('还需前日因子')
    await expect(selected).toHaveCount(0)
    expect(await requests(app)).toHaveLength(6)
    await next.press('Enter')
    await expect(grid.locator('td button')).toHaveCount(12)
    const base = await inspectShift(sheet, '2026-03-26', '2026-03-27')
    const verified = await inspectSessionFactors(sheet, '2026-03-26', '2026-03-27', base)
    expect(verified).toMatchObject({
      files: [
        [32, 1, 1, 30],
        [32, 1, 1, 30],
      ],
      shared: 28,
      onlyBefore: 14,
      onlyAfter: 4,
      all: { status: [25, 1, 1, 1] },
    })
    const exact = grid.locator('[data-bucket="changed-same"]')
    await exact.press('Enter')
    await expect(selected).toContainText('精确相同')
    await sheet.getByLabel('表内查找').fill('600667')
    await expect(exact).toHaveAttribute('aria-pressed', 'false')
    await expect(selected).toContainText('前日因子 1.00')
    await expect(selected).toContainText('前收 26.50')
    await expect(selected).toContainText('换算到分 25.00')
    await expect(sheet.locator('.shift-compare')).toContainText('变为下跌')
    await button('重置筛选').click()
    await exact.click()
    await grid.evaluate(n => n.scrollIntoView({ block: 'start' }))
    await screen(page, 'factors-desk')
    await sheet.locator('[data-group="onlyAfter"]').press('Enter')
    await expect(selected).toHaveCount(0)
    await expect(exact).toHaveAttribute('aria-pressed', 'false')
    await grid.locator('[data-bucket="noDay"]').click()
    await expect(selected).toContainText('仅缺当日因子')
    await expect(sheet.locator('.shift-count[aria-pressed=true]')).toHaveCount(0)
    await button('清除因子').press('Enter')
    await expect(selected).toHaveCount(0)
    await expect(sheet.locator('.table-tally strong')).toHaveText('匹配 32 / 32 条')
    await expect(first).toBeEnabled()
    await button('清除前日对照').click()
    await expect(grid).toHaveCount(0)
    await page.keyboard.press('Escape')
    expect(await storage()).toBe(saved)
    expect(await requests(app)).toEqual(
      ['daily_kline', 'adj_factor'].flatMap(kind =>
        ['20260327', '20260326'].flatMap(day => [
          'https://money-tree.eyunzhu.com/' + kind + '/date/' + day + '.csv?response=json',
          'https://money-tree-data.eyunzhu.com/' + kind + '/date/' + day + '.csv?sample=fiction',
        ]),
      ),
    )
  } finally {
    await close()
  }
})
test('两日因子核对大字小窗逐项查证，换日不保留换算和选中行', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('factors-small'))
  try {
    await intercept(app, { shift: true })
    await demo(page)
    await page.keyboard.press('Control+,')
    await page.getByRole('radio', { name: '深色' }).click()
    await page.getByRole('radio', { name: '130%' }).click()
    await page.keyboard.press('Escape')
    await resize(app, page, 426, 760)
    const { sheet, grid, first, next, date, selected } = await openSessionFactors(page)
    await first.click()
    await next.click()
    await grid.locator('[data-bucket="changed-rounds"]').press('Enter')
    await expect(selected).toContainText('取整后相同')
    await grid.evaluate(n => n.scrollIntoView({ block: 'start' }))
    await screen(page, 'factors-small')
    await grid.locator('summary').press('Enter')
    await expect(grid.locator('.factor-stamp')).toHaveCount(2)
    for (const w of [426, 600, 880, 1070, 1350]) {
      await resize(app, page, w, 794)
      expect(
        await sheet.evaluate(el =>
          Array.from(
            el.querySelectorAll(
              '.sheet-body,.factor-panes,.factor-groups,.factor-count,.factor-grid,.factor-stamp,.factor-line,table,th,td',
            ),
          )
            .filter(n => n.scrollWidth > n.clientWidth + 1)
            .map(n => n.className),
        ),
      ).toEqual([])
    }
    await grid.locator('[data-bucket="neither"]').press('Enter')
    await expect(selected).toContainText('两日都缺因子')
    await grid.locator('[data-bucket="missing-missing"]').press('Enter')
    await expect(selected).toContainText('不回填')
    await date.fill('2026-03-23')
    await expect(grid).toHaveCount(0)
    await expect(selected).toHaveCount(0)
    await expect(sheet.locator('.shift-grid,.table-stamp,.table-row')).toHaveCount(0)
    expect(await requests(app)).toHaveLength(8)
  } finally {
    await close()
  }
})
test('两日因子核对错日前日回包被拒，保留当日因子和原表直到手查成功', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('factors-error'))
  try {
    await intercept(app, { shift: true, factorFault: 'date' })
    const { grid, sheet, first, next, button, selected } = await openSessionFactors(page)
    await first.click()
    await next.click()
    await expect(grid.getByRole('alert')).toContainText('因子表列、日期或代码不符')
    await expect(sheet.locator('.shift-grid')).toBeVisible()
    await expect(selected).toHaveCount(0)
    await expect(grid.locator('.factor-stamp')).toHaveCount(1)
    await next.press('Enter')
    await expect(grid.locator('td button')).toHaveCount(12)
    await expect(grid.getByRole('alert')).toHaveCount(0)
    await button('清除收盘表').press('Enter')
    await expect(grid).toHaveCount(0)
    expect(await requests(app)).toHaveLength(10)
  } finally {
    await close()
  }
})

test('两日因子核对前日未返回时取消，切换日期后到达的记录不重现', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('factors-late'))
  try {
    await intercept(app, { shift: true, factorFault: 'late' })
    const { grid, sheet, first, next, button, date } = await openSessionFactors(page)
    await first.press('Enter')
    await next.press('Enter')
    await expect.poll(() => requests(app).then(r => r.length)).toBe(8)
    await expect(button('清除前日对照')).toBeDisabled()
    await button('取消查询').press('Enter')
    await expect(grid.getByRole('alert')).toContainText('取消因子查询')
    await date.fill('2026-03-23')
    await app.evaluate(() => {
      ;(globalThis as typeof globalThis & { completeFactors: () => void }).completeFactors()
    })
    await expect(grid).toHaveCount(0)
    await expect(
      sheet.locator('.factor-line,.shift-grid,.table-stamp,.table-selected,[role=alert]'),
    ).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page
      .getByRole('dialog', { name: '沪深真实行情' })
      .getByRole('button', { name: '沪深收盘表', exact: true })
      .click()
    await expect(sheet.locator('.factor-grid,.table-stamp,[role=alert]')).toHaveCount(0)
    expect(await requests(app)).toHaveLength(8)
  } finally {
    await close()
  }
})

test('盘后分时固定起点后按真实钟表查看价差，跨午休、缺行与累计回退不移位', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('minute-offsets'))
  try {
    await intercept(app, { archive: true })
    await resize(app, page, 1490, 1050)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const field = panel.getByLabel('沪深股票代码')
    await field.fill('600667')
    await field.press('Enter')
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    await panel.getByRole('radio', { name: '盘后分时' }).click()
    const area = panel.getByRole('region', { name: '盘后分时', exact: true })
    const go = (name: string) => area.getByRole('button', { name, exact: true })
    const card = (wait: number) => area.locator('.minute-offset[data-wait="' + wait + '"]')
    const cursor = area.getByRole('slider', { name: '查看分钟' })
    await go('查询盘后分时').press('Enter')
    await expect(cursor).toHaveValue('240')
    expect(await inspectOffsets(area)).toEqual({
      positions: 7,
      compared: 16,
      absent: 1,
      lunch: 4,
      closed: 7,
      volumes: 11,
    })
    await cursor.fill('31')
    await go('固定起点').press('Enter')
    await expect(card(5)).toContainText('终点缺行')
    await expect(card(15)).toContainText('中间缺 2 格')
    await expect(card(15).locator('b')).not.toHaveText('—')
    await go('查看 10:06 的分钟').press('Enter')
    await expect(cursor).toHaveValue('36')
    await expect(go('查看 10:06 的分钟')).toBeFocused()
    await expect(area.locator('[data-minute-anchor]')).toHaveAttribute('data-minute-anchor', '31')
    await go('回到起点').press('Enter')
    await expect(cursor).toHaveValue('31')
    await cursor.fill('176')
    await go('改用当前分钟').press('Enter')
    await expect(card(5)).toContainText('累计回退 1 次')
    await expect(card(5)).toContainText('区间量额未算')
    await expect(card(1).locator('.minute-offset-volume')).toBeVisible()
    await cursor.fill('122')
    await go('改用当前分钟').press('Enter')
    await expect(card(1)).toContainText('起点缺行')
    await area.locator('.minute-chart svg').hover({ position: { x: 82, y: 56 } })
    await expect(cursor).not.toHaveValue('122')
    await expect(area.locator('.minute-offsets .minute-mark')).toContainText('13:02')
    await page.mouse.move(5, 5)
    await cursor.fill('40')
    await go('改用当前分钟').press('Enter')
    await go('查看 10:40 的分钟').press('Enter')
    await expect(cursor).toHaveValue('70')
    await area.locator('.minute-chart').evaluate(e => e.scrollIntoView({ block: 'start' }))
    await screen(page, 'minute-delta')
    expect(await requests(app)).toHaveLength(2)
    await area.getByRole('combobox', { name: '分时交易日' }).selectOption({ index: 1 })
    await expect(area.locator('.minute-offsets')).toHaveCount(0)
    await go('查询盘后分时').press('Enter')
    await expect(area).toContainText('收盘价不同')
    await expect(go('固定起点')).toHaveCount(0)
    await expect(area.locator('.minute-offsets')).toHaveCount(0)
    expect(await requests(app)).toHaveLength(3)
  } finally {
    await close()
  }
})
test('盘后分时固定起点深色大字小窗只查当前归档，不带入新代码', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('minute-offset-small'))
  try {
    await intercept(app, { archive: true })
    await demo(page)
    await page.keyboard.press('Control+,')
    await page.getByRole('radio', { name: '深色' }).click()
    await page.getByRole('radio', { name: '130%' }).click()
    await page.keyboard.press('Escape')
    await resize(app, page, 434, 780)
    await page.getByRole('button', { name: '查看真实行情', exact: true }).click()
    const panel = page.getByRole('dialog', { name: '沪深真实行情' })
    const field = panel.getByLabel('沪深股票代码')
    await field.fill('600667')
    await field.press('Enter')
    await panel.getByRole('radio', { name: '盘后分时' }).click()
    const area = panel.getByRole('region', { name: '盘后分时', exact: true })
    const current = area.getByRole('region', { name: '晚看几分钟' })
    const go = (name: string) => area.getByRole('button', { name, exact: true })
    await go('查询盘后分时').press('Enter')
    await go('午后').press('Enter')
    await go('固定起点').press('Enter')
    await expect(current).toContainText('13:00')
    await expect(current).toContainText('修补')
    await go('查看 13:05 的分钟').click()
    await expect(current.locator('[data-current=true]')).toContainText('中间缺 1 格')
    const fits = async () =>
      expect(
        await panel.locator('.sheet-body').evaluate(el => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1)
    await fits()
    await current.evaluate(el => el.scrollIntoView({ block: 'start' }))
    await screen(page, 'minute-delta-small')
    await go('清除起点').press('Enter')
    await expect(go('固定起点')).toBeFocused()
    await expect(current).toHaveCount(0)
    await expect(area.locator('.minute-read')).toContainText('13:05')
    await go('收盘').press('Enter')
    await go('固定起点').press('Enter')
    await expect(current.locator('.minute-offset button:disabled')).toHaveCount(4)
    await fits()
    await go('清除分时').press('Enter')
    await expect(current).toHaveCount(0)
    await expect(panel.getByTestId('online-price')).toHaveText('26.25')
    await go('查询盘后分时').press('Enter')
    await expect(go('固定起点')).toBeVisible()
    await expect(current).toHaveCount(0)
    await go('固定起点').press('Enter')
    await field.fill('000001')
    await expect(current).toHaveCount(0)
    await expect(area).toHaveCount(0)
    expect(await requests(app)).toHaveLength(3)
  } finally {
    await close()
  }
})

test('千日行情对照中断单列连接故障，保留旧价，不显示原异常或自行重试', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('basis-connection'))
  try {
    await intercept(app, { lengthy: true, pairDrop: true })
    await resize(app, page, 1176, 928)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    await page.getByRole('button', { name: '千日行情', exact: true }).click()
    const modal = page.getByRole('dialog', { name: '千日行情' })
    const click = (name: string) => modal.getByRole('button', { name, exact: true }).click()
    await modal.getByLabel('股票代码', { exact: true }).fill('600667')
    await click('查询原价')
    await click('查询比例前复权')
    await modal.getByRole('radio', { name: '复权比例' }).click()
    await modal.getByText('对照另一家的前复权', { exact: true }).click()
    await click('查询这两天的前复权')
    const panel = modal.getByRole('region', { name: '两家前复权对照' })
    await expect(panel).toContainText('两日八项')
    const before = await panel.innerText()
    await click('刷新这两天的前复权')
    const error = modal.locator('.paired-box [role=alert]')
    await expect(error).toHaveAttribute('data-quote-issue', 'before-response')
    await expect(error).toContainText('未收到可用响应')
    await expect(error).toContainText('保留上次对照')
    await expect(modal).not.toContainText('test-only interrupted request')
    expect(await panel.innerText()).toEqual(before)
    await click('更早一对')
    await expect(error).toHaveCount(0)
    await expect(panel).toHaveCount(0)
    expect(await requests(app)).toHaveLength(4)
  } finally {
    await close()
  }
})

test('本页区间对照在五只之间同步，空白日不跳过，换页与成功刷新清除区间', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('watch-days'))
  try {
    await intercept(app, { lengthy: true })
    await resize(app, page, 1480, 1080)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const modal = page.getByRole('dialog', { name: '沪深真实行情' })
    for (const code of ['600321', '300123', '600322', '300124', '600325', '600000']) {
      await modal.getByLabel('沪深股票代码').fill(code)
      await modal.getByRole('button', { name: '收藏代码' }).click()
    }
    await page.keyboard.press('Escape')
    const board = page.getByRole('region', { name: '收藏行情' })
    const area = board.locator('.wi-review')
    const toggle = area.locator('summary')
    const action = (name: string) => board.getByRole('button', { name, exact: true })
    const cursor = area.getByRole('slider', { name: '区间对照日' })
    const result = area.getByRole('status')
    await action('查询本页 5 只').press('Enter')
    await expect(toggle).toContainText('本页区间对照')
    expect(
      await inspectInterval(board, ['600321.SH', '300123.SZ', '600322.SH', '300124.SZ', '600325.SH']),
    ).toEqual({ days: 30, paired: 3, gaps: 15 })
    await expect(cursor).toHaveCount(0)
    await toggle.press('Enter')
    await expect(result).toContainText('两端可比 4 / 5 只')
    await expect(result).toContainText('整页齐全 4 日')
    await expect(area.getByRole('group', { name: '300123.SZ 区间' })).toContainText('终点缺价')
    await action('全部 30 日').click()
    await expect(result).toContainText('两端可比 3 / 5 只')
    await expect(area.locator('.wi-plot')).toHaveCount(4)
    await expect(area.locator('.wi-miss')).toHaveCount(6)
    await cursor.fill('17')
    await expect(cursor).toHaveAttribute('aria-valuetext', /缺 5 只/)
    await expect(area.getByText('对照日 缺价')).toHaveCount(5)
    await cursor.press('ArrowRight')
    await expect(cursor).toHaveValue('18')
    await expect(area.getByText('对照日 缺价')).toHaveCount(0)
    await area.evaluate(el => el.scrollIntoView({ block: 'start' }))
    await screen(page, 'watch-interval')
    await action('最近两个齐全日').press('Enter')
    await expect(result).toContainText('两端可比 5 / 5 只')
    await expect(cursor).toHaveValue('28')
    await area.getByRole('combobox', { name: '区间起点' }).selectOption('10')
    await area.getByRole('combobox', { name: '区间终点' }).selectOption('17')
    await expect(result).toContainText('两端可比 0 / 5 只')
    await expect(cursor).toHaveValue('17')
    await toggle.press('Space')
    await toggle.press('Enter')
    await expect(cursor).toHaveValue('29')
    expect(await requests(app)).toHaveLength(1)
    await action('下一页收藏').click()
    await expect(area).toHaveCount(0)
    await action('上一页收藏').click()
    await expect(cursor).toHaveCount(0)
    await toggle.click()
    await action('刷新本页 5 只').click()
    await expect(cursor).toHaveCount(0)
    await toggle.click()
    await expect(cursor).toHaveValue('29')
    await action('清空报价').click()
    await expect(area).toHaveCount(0)
    expect(await requests(app)).toHaveLength(2)
  } finally {
    await close()
  }
})

test('本页区间对照支持首页单查与放大文字，失败保留时间和代码，改码即清', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('first-days'))
  try {
    await intercept(app)
    // DOMContentLoaded can precede the first render that registers the window shortcuts.
    const form = page.getByRole('region', { name: '首页单查' })
    await expect(form).toBeVisible()
    await page.keyboard.press('Control+,')
    await page.getByRole('radio', { name: '深色' }).click()
    await page.getByRole('radio', { name: '130%' }).click()
    await page.keyboard.press('Escape')
    await resize(app, page, 426, 760)
    const area = form.locator('.wi-review')
    const field = form.getByRole('textbox', { name: '首页沪深股票代码' })
    await field.fill('600000')
    await field.press('Enter')
    await area.locator('summary').press('Enter')
    await expect(area.getByRole('status')).toContainText('两端可比 1 / 1 只')
    await area.getByRole('button', { name: '末 10 日' }).click()
    const cursor = area.getByRole('slider', { name: '区间对照日' })
    await cursor.press('Home')
    await expect(cursor).toHaveValue('20')
    const row = area.getByRole('group', { name: '600000.SH 区间' })
    for (const note of ['源端旧缓存', '行情源已降级', '仅按请求关联', '较起点 0.00%'])
      await expect(row).toContainText(note)
    await row.evaluate(el => el.scrollIntoView({ block: 'end' }))
    await screen(page, 'first-interval')
    expect(
      await area.evaluate(el =>
        Math.max(
          ...[el, ...el.querySelectorAll('div,select,label')].map(n => n.scrollWidth - n.clientWidth),
        ),
      ),
    ).toBeLessThanOrEqual(1)
    await form.getByRole('button', { name: '手动刷新' }).click()
    await expect(form.getByRole('alert')).toContainText('保留上次结果')
    await expect(area).toContainText('保留上次成功结果')
    await expect(cursor).toHaveValue('20')
    await field.fill('300017')
    await expect(area).toHaveCount(0)
    expect(await requests(app)).toHaveLength(2)
  } finally {
    await close()
  }
})

test('前复权两日对照明确提示来源失败，按冷却时间手动恢复，刷新失败保留原对照', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('pair-upstream'))
  try {
    await intercept(app, { lengthy: true, pairUpstream: true })
    await resize(app, page, 476, 840)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    await page.getByRole('button', { name: '千日行情', exact: true }).click()
    const modal = page.getByRole('dialog', { name: '千日行情' })
    const button = (name: string) => modal.getByRole('button', { name, exact: true })
    await modal.getByLabel('股票代码', { exact: true }).fill('000001')
    await button('查询原价').click()
    await button('查询比例前复权').click()
    await modal.getByRole('radio', { name: '复权比例' }).click()
    await modal.getByText('对照另一家的前复权', { exact: true }).click()

    const panel = modal.getByRole('region', { name: '两家前复权对照' })
    const query = button('查询这两天的前复权')
    const error = modal.locator('.paired-box [role=alert]')
    const message = 'A股数据 API 未能完成两日查询。稍后可手动重试。'
    await query.press('Enter')
    await expect(error).toHaveAttribute('data-quote-issue', 'upstream')
    await expect(query).toBeDisabled()
    await expect(modal).toContainText('秒后可再次手动查询')
    await expect(error).toHaveText(message)
    await expect(panel).toHaveCount(0)
    await expect(modal).not.toContainText('test-only upstream detail')
    await expect(query).toBeEnabled()
    const first = await requests(app)
    expect(first).toHaveLength(3)
    expect(first[2]).toContain('kline?code=sz000001&period=day&count=2&start=')

    await query.press('Enter')
    await expect(panel).toContainText('两日八项')
    await expect(error).toHaveCount(0)
    const prior = await panel.innerText()
    await button('刷新这两天的前复权').click()
    await expect(error).toHaveAttribute('data-quote-issue', 'upstream')
    await expect(error).toHaveText(message + ' 保留上次对照。')
    await expect(modal).not.toContainText('test-only upstream detail')
    expect(await panel.innerText()).toBe(prior)
    expect(await modal.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await button('更早一对').click()
    await expect(panel).toHaveCount(0)
    await expect(error).toHaveCount(0)
    expect(await requests(app)).toEqual([...first, first[2], first[2]])
  } finally {
    await close()
  }
})
