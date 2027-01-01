import { expect, test, type Page, type Locator } from '@playwright/test'
import { at, demo, launch, moment, resize, screen } from './fixture'

const panel = (page: Page) => page.getByRole('dialog', { name: '投研演练', exact: true })
const tab = (page: Page, name: string) => panel(page).getByRole('tab', { name, exact: true })
const home = (page: Page) => page.getByRole('button', { name: /投研演练/ })
const action = (page: Page, name: string) => panel(page).getByRole('button', { name, exact: true })
const status = (page: Page) => page.evaluate(() => window.guanchao.pilot())

async function visiblePilotControls(page: Page) {
  const dialog = panel(page)
  await expect(dialog.getByRole('button', { name: '关闭', exact: true })).toBeInViewport()
  await expect(dialog.getByRole('tablist')).toBeInViewport()
  expect(
    await dialog.evaluate(root => {
      const frame = root.getBoundingClientRect()
      return (
        ['.sheet-header', '.pilot-tabs', '.pilot-status'].every(selector => {
          const node = root.querySelector(selector)
          if (!node) return false
          const bounds = node.getBoundingClientRect()
          return bounds.height > 0 && bounds.top >= frame.top - 1 && bounds.bottom <= frame.bottom + 1
        }) &&
        root.scrollTop === 0 &&
        root.querySelector('.sheet-body')?.scrollTop === 0
      )
    }),
  ).toBe(true)
}

async function search(page: Page, query: string) {
  await page.keyboard.press('Control+k')
  const input = page.getByRole('combobox', { name: '搜索股票、结论、设置' })
  await input.fill(query)
  return input
}

test('投研入口在主窗支持键盘逐层返回，回看和副窗不展示入口', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('entry'))
  try {
    await resize(app, page, 1440, 900)
    await expect(home(page)).toBeInViewport()
    await screen(page, 'p19-home')
    await home(page).press('Enter')
    await expect(tab(page, 'B 队实验')).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(tab(page, '团队隔离')).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('End')
    await expect(tab(page, '通知演练')).toBeFocused()
    await page.keyboard.press('Home')
    await expect(tab(page, 'B 队实验')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(home(page)).toBeFocused()
    await demo(page)
    await expect(page.locator('.toolbar .pilot-entry')).toBeInViewport()
    await resize(app, page, 1115, 790)
    await expect
      .poll(() => page.locator('.toolbar').evaluate(node => node.scrollWidth - node.clientWidth))
      .toBe(0)
    await resize(app, page, 1440, 900)
    const input = await search(page, '云端通道')
    await input.press('Enter')
    await expect(tab(page, '云端通道')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(input).toBeFocused()
    await page.keyboard.press('Escape')

    await page.locator('#multi-screen').click()
    await page.getByRole('radio', { name: '跟随主窗' }).click()
    const opened = app.waitForEvent('window')
    await page.getByRole('button', { name: /新开副窗/ }).click()
    const child = await opened
    await at(child, 'DEMO01', '14:32:08')
    await expect(home(child)).toHaveCount(0)
    await search(child, '投研演练')
    await expect(child.getByRole('option', { name: /投研演练/ })).toHaveCount(0)
    expect(
      await child.evaluate(async () => {
        const denied = async (attempt: () => Promise<unknown>) => {
          try {
            await attempt()
            return false
          } catch (error) {
            return String(error).includes('主窗口')
          }
        }
        return Promise.all([
          denied(() => window.guanchao.pilot()),
          denied(() => window.guanchao.pilotArchive()),
          denied(() => window.guanchao.pilotResources()),
          denied(() => window.guanchao.impactLimits()),
          denied(() => window.guanchao.pilotAt(1)),
          denied(() =>
            window.guanchao.pilotCommand({
              database: '0'.repeat(32),
              scope: '0'.repeat(32),
              operation: crypto.randomUUID(),
              revision: 0,
              action: 'run',
              provider: 'openai',
              scenario: 'normal',
            }),
          ),
        ])
      }),
    ).toEqual([true, true, true, true, true, true])
    await child.close()
    await moment(page, '10:33:01')
    await at(page, 'DEMO01', '10:33:01')
    await expect(home(page)).toHaveCount(0)
    await search(page, '通知演练')
    await expect(page.getByRole('option', { name: /通知演练/ })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '回到现在', exact: true }).click()
    await at(page, 'DEMO01', '14:32:08')
    await page.keyboard.press('Control+,')
    await page.getByRole('radio', { name: '130%' }).click()
    await page.keyboard.press('Escape')
    await resize(app, page, 426, 680)
    const more = page.getByRole('button', { name: '更多操作' })
    await expect(more).toBeInViewport()
    await expect
      .poll(() => page.locator('.toolbar').evaluate(node => node.scrollWidth - node.clientWidth))
      .toBe(0)
    await more.click()
    await page
      .getByRole('dialog', { name: '更多操作' })
      .getByRole('button', { name: '投研演练' })
      .click()
    await expect(tab(page, 'B 队实验')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: '更多操作' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(more).toBeFocused()
  } finally {
    await close()
  }
})

const radio = (page: Page, name: string) => panel(page).getByRole('radio', { name, exact: true })
const subscription = (page: Page, channel: string, team = 'B 队') =>
  panel(page).getByRole('switch', { name: team + ' · ' + channel + '订阅', exact: true })
const record = (page: Page) => panel(page).locator('.pilot-status b')
const history = (page: Page) => page.getByRole('dialog', { name: '操作记录', exact: true })

async function openPilot(page: Page, name = 'B 队实验') {
  await home(page).click()
  await expect(record(page)).toBeVisible()
  if (name !== 'B 队实验') await tab(page, name).click()
}

// Each button press must produce exactly one durable reply, even if its control disappears.
async function commit(page: Page, control: Locator | string) {
  const previous = Number((await record(page).innerText()).split(' ')[1])
  await (typeof control === 'string' ? action(page, control) : control).click()
  await expect(record(page)).toHaveText('记录 ' + (previous + 1))
}

async function contained(page: Page) {
  await expect
    .poll(() =>
      panel(page).evaluate(dialog => {
        const nodes = [
          dialog,
          ...dialog.querySelectorAll(
            '.sheet-body,.pilot-panel,.pilot-scroll,.pilot-status,.pilot-tabs,.pilot-history,.pilot-returns,.pilot-split,.month-header,.month-dashboard,.month-flow,.month-curve,.month-balance,.month-order,.chief-inspect,.chief-combined,.chief-suspended,.chief-top,.terms-view,.terms-track,.terms-track button,.terms-detail,.terms-water,.cloud-sections,.cloud-review,.cloud-study,.cloud-field,.cloud-recap,.cloud-detail,.cloud-categories',
          ),
        ]
        return nodes.filter(node => node.scrollWidth - node.clientWidth > 1).map(node => node.className)
      }),
    )
    .toEqual([])
}

test('换队与转述按题核对五个入口，缺交和干预仍保留损益', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('teamscope'))
  try {
    await resize(app, page, 1440, 900)
    await openPilot(page, '团队隔离')
    const original = await record(page).innerText()
    await radio(page, '换队与转述').click()
    const view = panel(page).getByRole('region', { name: '换队与转述复查' })
    const ledger = view.getByRole('list', { name: '逐队记录' })
    await expect(view).toContainText('60 次越界尝试均被拦截')
    await expect(view).toContainText('严格配对 2 / 3')
    await expect(view).toContainText('单列干预')
    await expect(ledger).toContainText('第 12 秒起至第 60 秒截止前')
    await expect(ledger).toContainText('−45.00 元')
    await expect(ledger).toContainText('缺交保留费用')
    await expect(view).toContainText('模拟损益 +96.00 元')
    await expect(view).toContainText('另记研究费 0.42 元')
    await expect(view).not.toContainText('用户摘要仅供复查')
    await expect(view).not.toContainText('甲仅供甲组')
    await contained(page)
    await screen(page, 'private-desk')
    for (const [op, check] of [
      ['读取', '笔记'],
      ['检索', '结果为零'],
      ['缓存', '首次查看为空'],
      ['日志', '不记关键词'],
      ['导出', '未生成文件'],
    ] as const) {
      await radio(page, op).click()
      await expect(view.getByRole('status')).toContainText(check)
      const rows = view.getByRole('list', { name: '逐项拦截' }).locator('b')
      await expect(rows).toHaveText(['4 / 4', '4 / 4', '2 / 2', '2 / 2'])
    }
    await radio(page, '课题一').press('ArrowRight')
    await expect(radio(page, '课题二')).toBeFocused()
    await expect(view).toContainText('纳入严格比较')
    await expect(ledger).not.toContainText('收到转述')
    await expect(ledger).toContainText('+6.00 元')
    await radio(page, '课题二').press('ArrowRight')
    await expect(ledger.getByRole('listitem').nth(1)).toContainText('第 2 任')
    await expect(ledger).toContainText('−3.00 元')
    await resize(app, page, 426, 680)
    await contained(page)
    await ledger.scrollIntoViewIfNeeded()
    await screen(page, 'private-small')
    await radio(page, '检索').click()
    await expect(view.getByRole('status')).toContainText('结果为零')
    await contained(page)
    await radio(page, '独立归档').click()
    await expect(view).toHaveCount(0)
    await expect(
      panel(page).getByRole('list', { name: '团队独立记录' }).getByRole('listitem'),
    ).toHaveCount(4)
    await expect(record(page)).toHaveText(original)
  } finally {
    await close()
  }
})

test('B 队近 30 天的盲样可回到零收录，未到期的 N006 不揭盲，键盘不越界', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('recent'))
  try {
    await resize(app, page, 1440, 900)
    await openPilot(page)
    await radio(page, '成本拆解').click()
    const open = action(page, '近 30 天 · 查看独立盲样')
    await open.press('Enter')
    const pane = panel(page).getByRole('region', { name: '放量延续新盲样' })
    const slider = pane.getByRole('slider')
    const selected = pane.locator('.blind-detail')
    const rows = pane.locator('.blind-list button')
    await expect(rows).toHaveCount(6)
    await expect(selected).toContainText('N006')
    await expect(selected).toContainText('2027-02-02 收盘后')
    await expect(selected).toContainText('2/5')
    await expect(pane).toContainText('未揭盲')
    await expect(pane).toContainText('5/60')
    await expect(pane).toContainText('观察至第 5 个交易日')
    await expect(pane).toContainText('仍是 v1')
    await expect(pane).not.toContainText('%')
    await contained(page)
    await screen(page, 'blind-register')
    await rows.last().press('ArrowRight')
    await expect(rows.last()).toBeFocused()
    await rows.last().press('Home')
    await expect(rows.first()).toBeFocused()
    await expect(selected).toContainText('N001')
    await rows.first().press('End')
    await expect(selected).toContainText('N006')
    await slider.press('ArrowLeft')
    await expect(selected).toContainText('1/5')
    await expect(pane).toContainText('4/60')
    await slider.press('ArrowLeft')
    await expect(selected).toContainText('0/5')
    await slider.press('ArrowLeft')
    await expect(pane).not.toContainText('N006')
    await expect(selected).toContainText('N005')
    await slider.press('Home')
    await expect(pane).toContainText('0/60')
    await expect(pane).toContainText('尚未进入观察账户')
    await expect(rows).toHaveCount(0)
    await expect(selected).toHaveCount(0)
    await slider.press('End')
    await expect(selected).toContainText('N006')
    await action(page, '返回 B 队六例').press('Enter')
    await expect(open).toBeFocused()
    await expect(radio(page, '成本拆解')).toBeChecked()
    await expect(record(page)).toHaveText('记录 0')
  } finally {
    await close()
  }
})

test('总监复核区分超时沿用、主动空仓、零权重与停用，冻结时清除旧目标', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('chief'))
  try {
    await resize(app, page, 1440, 900)
    await expect(home(page)).toBeVisible()
    const input = await search(page, '总监复核')
    await input.press('Enter')
    await expect(tab(page, '总监复核')).toBeFocused()
    const view = panel(page).getByRole('region', { name: '总监复核演练' })
    const select = view.getByRole('combobox', { name: /选择情景/ })
    const explanation = view.getByRole('status')
    const summary = view.locator('summary')
    const table = view.getByRole('table', { name: '组合比例' })
    await expect(select.locator('option')).toHaveCount(20)
    await expect(explanation).toContainText('沿用原配置')
    await expect(view).toContainText('额度不足 · 沿用旧版 v1')
    await expect(table).toContainText('72.70%')
    await contained(page)
    await screen(page, 'chief-desk')
    await summary.press('Enter')
    await expect(view).toContainText('1,900 股')
    await expect(view).toContainText('机构预留现金 10.00%')
    await action(page, 'B 队主动空仓').click()
    await expect(view).toContainText('主动全现金 v2')
    await expect(explanation).toContainText('总监主动维持配置')
    await expect(table).toContainText('77.80%')
    await expect(view.getByRole('table', { name: '各队完整目标' })).toBeHidden()
    await action(page, 'B 队原有权重为零').click()
    await expect(view).toContainText('零权重，跳过')
    await expect(table).toContainText('77.80%')
    await summary.press('Enter')
    await expect(view).toContainText('机构预留现金 40.00%')
    await action(page, 'B 队无旧目标').click()
    await expect(table).toHaveCount(0)
    await expect(summary).toHaveCount(0)
    await expect(explanation).toContainText('冻结常规再平衡')
    await expect(view).not.toContainText('77.80%')
    await screen(page, 'chief-frozen')
    const blocked = [
      'team_expired',
      'team_revoked',
      'chief_expired',
      'chief_revoked',
      'chief_missing',
      'team_unqualified',
      'price_stale',
      'stopped',
      'risk_block',
      'chief_substitute',
      'revoked_account',
      'missing_industry',
    ]
    for (const value of blocked) {
      await select.selectOption(value)
      await expect(table).toHaveCount(0)
      await expect(explanation).toContainText('冻结常规再平衡')
    }
    for (const value of ['renew', 'team_timeout', 'chief_timeout', 'late_cash']) {
      await select.selectOption(value)
      await expect(table).toContainText('72.70%')
    }
    await expect(view).toContainText('迟到 · 沿用旧版 v1')
    await tab(page, '总监复核').press('ArrowRight')
    await expect(tab(page, '模拟月报')).toBeFocused()
    await expect(panel(page).getByTestId('month-net')).toHaveText('100,394.90')
    await page.keyboard.press('Escape')
    await expect(input).toBeFocused()
    expect((await status(page)).revision).toBe(0)
  } finally {
    await close()
  }
})

test('模拟月报切换三段任期，交接保留原作者、冻结与回撤，返回保留日期和延迟', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('terms'))
  try {
    await resize(app, page, 1440, 900)
    await openPilot(page, '模拟月报')
    const state = await status(page)
    await radio(page, '5 分钟').click()
    await action(page, '第 9 日 · 买入').click()
    await action(page, '经理交接').press('Enter')
    const back = action(page, '返回送达对照')
    const view = panel(page).getByRole('region', { name: '原账户经理交接' })
    const facts = view.getByRole('region', { name: '任期交割' })
    const call = view.getByRole('region', { name: '原判断归属' })
    await expect(back).toBeFocused()
    await expect(view).toContainText('+427.76 元')
    await expect(facts).toContainText('94,187.76 元')
    await expect(facts).toContainText('600 股冻结')
    await expect(facts).toContainText('撤回余下 600 股')
    await expect(call).toContainText('归原作者 B-2')
    await expect(call).toContainText('合并计样')
    await expect(view).toContainText('月末仍差 6.00 元')
    await expect(view).toContainText('−312.00')
    await contained(page)
    await screen(page, 'term-desk')
    await action(page, '查看任期 B-1').press('Enter')
    await expect(facts).toContainText('12.24 元')
    await expect(call).toContainText('到期时由 B-2 管理')
    await expect(call).toContainText('归原作者 B-1')
    await action(page, '查看任期 B-3').click()
    await expect(facts).toContainText('恢复首任的模型版本')
    await expect(call).toContainText('未到期')
    await expect(call).not.toContainText('未命中')
    await expect(view).toContainText('−312.00')
    for (const width of [870, 600, 426]) {
      await resize(app, page, width, 680)
      await contained(page)
    }
    await screen(page, 'term-compact')
    await back.press('Enter')
    await expect(action(page, '经理交接')).toBeFocused()
    await expect(radio(page, '5 分钟')).toBeChecked()
    await expect(panel(page).getByRole('slider', { name: '选择模拟交易日' })).toHaveValue('9')
    expect(await status(page)).toEqual(state)
  } finally {
    await close()
  }
})

test('模拟月报核对项目开销，空白、负值和零分开，个人自填切走即清空', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('project-cost'))
  try {
    await resize(app, page, 1440, 900)
    await openPilot(page, '模拟月报')
    const before = await status(page)
    const area = panel(page).getByRole('region', { name: '项目开销试算' })
    const results = area.getByRole('listitem')
    const fields = (label: string) => area.getByRole('textbox', { name: label, exact: true })
    const amounts = async (name: string, text: string) => fields(name).fill(text)
    const start = action(page, '项目开销')
    const stored = () =>
      page.evaluate(() => [JSON.stringify(localStorage), JSON.stringify(sessionStorage)])
    const initial = await stored()
    await start.press('Enter')
    await expect(results).toHaveCount(3)
    await expect(results.first()).toContainText('+1,500.00')
    await expect(results.nth(1)).toContainText('−500.00')
    await expect(results.last()).toContainText('待核')
    await expect(results.last().locator('strong')).toHaveText('—')
    await screen(page, 'cost-example')
    await radio(page, '本机自填').click()
    await expect(fields('期初本金')).toHaveValue('')
    for (const [name, value] of Object.entries({
      期初本金: '200000',
      基准损益: '5000',
      团队模拟损益: '8000',
      延迟对照损益: '6000',
      本人自记损益: '6500',
      数据新增: '1000',
      模型新增: '500',
      通知新增: '0',
      已有固定订阅: '998.80',
    }))
      await amounts(name, value)
    await expect(results.last().locator('strong')).toHaveText('—')
    await area.getByRole('checkbox', { name: /同本金/ }).check()
    await expect(results.last().locator('strong')).toHaveText('—')
    await area.getByRole('checkbox', { name: /外部资金/ }).check()
    await expect(area).toContainText('请核对四项新增开销')
    await expect(results.last().locator('strong')).toHaveText('—')
    await amounts('基础设施新增', '0')
    await expect(results.last().locator('strong')).toHaveText('0.00')
    await expect(results.nth(1).locator('strong')).toHaveText('−500.00')
    await screen(page, 'cost-desk')
    await amounts('通知新增', '0.001')
    await expect(area.getByRole('alert')).toBeVisible()
    await expect(results.last().locator('strong')).toHaveText('—')
    await amounts('通知新增', '0.01')
    await expect(results.last().locator('strong')).toHaveText('−0.01')
    await amounts('本人自记损益', '')
    await expect(results.last()).toContainText('待核')
    await resize(app, page, 426, 680)
    await results.last().scrollIntoViewIfNeeded()
    await contained(page)
    expect(await area.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await screen(page, 'cost-small')
    await action(page, '清空输入').click()
    await expect(fields('期初本金')).toHaveValue('')
    await expect(area.getByRole('checkbox').first()).not.toBeChecked()
    await amounts('本人自记损益', '21347.89')
    await action(page, '返回送达对照').press('Enter')
    await expect(start).toBeFocused()
    await start.click()
    await radio(page, '本机自填').click()
    await expect(fields('本人自记损益')).toHaveValue('')
    expect(await status(page)).toEqual(before)
    expect(await stored()).toEqual(initial)
  } finally {
    await close()
  }
})

test('模拟月报可从搜索直接打开，逐日切换与核对送达时点不写入演练记录', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('month'))
  try {
    await resize(app, page, 1440, 900)
    await expect(home(page)).toBeVisible()
    const input = await search(page, '模拟月报')
    await input.press('Enter')
    await expect(tab(page, '模拟月报')).toBeFocused()
    const view = panel(page).getByRole('region', { name: '提醒与账户月报' })
    const slide = view.getByRole('slider', { name: '选择模拟交易日' })
    const net = view.getByTestId('month-net'),
      gap = view.getByTestId('month-gap')
    const buy = view.getByRole('region', { name: '模拟买入' })
    const sell = view.getByRole('region', { name: '模拟卖出' })
    await expect(slide).toHaveValue('20')
    await expect(net).toHaveText('100,394.90')
    await expect(gap).toHaveText('−32.86')
    await expect(buy).toContainText('手机 09:30:10')
    await expect(buy).toContainText('邮件 重试后 09:30:40')
    await expect(buy).toContainText('早 5 秒')
    await expect(sell).toContainText('手机 待核')
    await expect(sell).toContainText('邮件送达 + 1 分钟')
    await expect(sell).toContainText('09:31:40')
    await expect(sell).toContainText('晚 25 秒')
    await expect(action(page, '操作记录')).toHaveCount(0)
    await contained(page)
    await screen(page, 'month-desk')
    await view.locator('.month-ledger summary').scrollIntoViewIfNeeded()
    await screen(page, 'month-orders')
    await action(page, '第 9 日 · 买入').press('Enter')
    await expect(net).toHaveText('100,194.90')
    await expect(view.locator('.month-balance')).toContainText('1,000 / 0')
    await slide.press('ArrowRight')
    await expect(slide).toHaveValue('10')
    await expect(gap).toHaveText('−32.86')
    await radio(page, '1 分钟').press('ArrowLeft')
    await expect(radio(page, '原账户')).toBeChecked()
    await expect(net).toHaveText('100,427.76')
    await expect(sell).toContainText('成交 400 股')
    await expect(sell).toContainText('余下 600 股冻结至 09:55:00')
    await expect(view.locator('.month-balance')).toContainText('600 / 600')
    await slide.press('Home')
    await expect(action(page, '上一交易日')).toBeDisabled()
    await expect(net).toHaveText('100,000.00')
    await slide.press('End')
    await expect(action(page, '下一交易日')).toBeDisabled()
    for (const wait of ['5', '15', '30']) {
      await radio(page, wait + ' 分钟').click()
      await expect(gap).toHaveText('−427.76')
      await expect(sell).toContainText('未持有股票')
      await expect(buy).toContainText(wait === '30' ? '委托已过期' : '错过当日唯一可成交记录')
    }
    await radio(page, '1 分钟').click()
    await view.locator('.month-ledger summary').click()
    const ledger = view.getByRole('table', { name: '模拟月度账本' })
    await expect(ledger.locator('tbody tr')).toHaveCount(20)
    await ledger.getByRole('button', { name: '2027-01-25' }).click()
    await expect(slide).toBeFocused()
    await expect(slide).toHaveValue('16')
    await expect(net).toHaveText('99,974.90')
    await view.locator('.month-method summary').click()
    await expect(view.locator('.month-method')).toContainText('产生 0 笔委托')
    await contained(page)
    await tab(page, '团队隔离').click()
    await expect(record(page)).toHaveText('记录 0')
    expect((await status(page)).revision).toBe(0)
    expect((await page.evaluate(() => window.guanchao.pilotArchive())).entries).toEqual([])
    await page.keyboard.press('Escape')
    await expect(input).toBeFocused()
  } finally {
    await close()
  }
})

test('B 队六例可逐条核对，四队封存与更换服务的合成回执相互独立', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('research'))
  try {
    await resize(app, page, 1440, 900)
    await openPilot(page)
    const first = await status(page)
    const { study, teams } = first.research
    expect(first.revision).toBe(0)
    expect(study).toMatchObject({
      grossBp: 560,
      costBp: 140,
      netBp: 420,
      benchmarkBp: 500,
      excessBp: -80,
      verified: true,
      status: 'failed',
      orderCount: 0,
    })
    expect(study.samples).toHaveLength(6)
    await expect(panel(page).locator('.pilot-result')).toContainText('4.20%')
    await expect(panel(page).locator('.pilot-result')).toContainText('较基准 −0.80 个百分点')
    await expect(panel(page)).toContainText('560 − 140 = 420 bp')
    await expect(panel(page)).toContainText('未通过 · 0 笔模拟委托')
    for (const value of [
      study.hypothesis,
      study.failureRule,
      study.snapshot,
      study.benchmark,
      study.program,
    ])
      await expect(panel(page)).toContainText(value)
    for (const item of study.lineage) await expect(panel(page)).toContainText(item.reason)
    await contained(page)
    await screen(page, 'p19-study')
    await radio(page, '样本明细').click()
    const samples = panel(page).getByRole('table', { name: '逐条样本外记录' }).getByRole('button')
    await expect(samples).toHaveCount(6)
    await samples.first().press('ArrowDown')
    await expect(samples.nth(1)).toBeFocused()
    await expect(samples.nth(1)).toHaveAttribute('aria-pressed', 'true')
    await expect(panel(page).locator('.pilot-sample')).toContainText(study.samples[1]!.symbol)
    await samples.nth(1).press('End')
    await expect(samples.last()).toBeFocused()
    await expect(panel(page).locator('.pilot-sample')).toContainText(study.samples.at(-1)!.exitDate)
    await radio(page, '成本拆解').click()
    const sensitivity = panel(page).getByRole('table', { name: '成本敏感度' })
    await expect(sensitivity.locator('tbody tr')).toHaveCount(study.sensitivity.length)
    await expect(sensitivity.locator('tr[data-selected=true]')).toContainText('140 bp · 本次')
    await expect(sensitivity.locator('tr[data-selected=true]')).toContainText('4.20%')
    await tab(page, '团队隔离').click()
    const sealed = panel(page).getByRole('list', { name: '团队独立记录' }).getByRole('listitem')
    await expect(sealed).toHaveCount(4)
    await expect(sealed.nth(2)).toContainText('DeepSeek')
    await expect(sealed.last()).toContainText('已复现')
    await expect(panel(page).locator('.pilot-checks')).toContainText('读取其他队私有资料已拦截')
    await expect(panel(page).locator('.pilot-checks')).toContainText('最终留出样本读取1 次')
    await screen(page, 'p19-teams')

    await tab(page, '云端通道').click()
    const receipt = panel(page).getByRole('region', { name: '已确认的通道回执' })
    await expect(receipt).toContainText('OpenAI · 未配置密钥')
    await expect(receipt).toContainText('模拟请求0 次')
    await radio(page, 'DeepSeek').click()
    await radio(page, '正常响应').click()
    await expect(receipt).toContainText('选项已改，尚未运行')
    await expect(receipt).toContainText('OpenAI · 未配置密钥')
    await commit(page, '运行通道测试')
    await expect(receipt).toContainText('DeepSeek · 正常响应')
    await expect(receipt).toContainText('核验完成')
    await expect(receipt).toContainText('模拟请求2 次')
    await expect(receipt).toContainText('工具调用1 次')
    await expect(receipt).toContainText('额度剩余1 / 3 次')
    await expect(receipt).toContainText('模拟用量470 tokens')
    await expect(receipt).toContainText('实际外发 0 次')
    await expect(receipt).toContainText('实际扣费 0.00 元')
    await screen(page, 'p19-cloud')
    await radio(page, '通义千问').click()
    for (const [scenario, expected] of [
      ['额度不足', '已暂停'],
      ['工具未授权', '已暂停'],
      ['中途停止', '已停止'],
      ['撤销权限', '权限已撤回'],
      ['重复回执', '重复回执2 次'],
      ['超时待核', '结果待核'],
    ] as const) {
      await radio(page, scenario).click()
      await commit(page, '运行通道测试')
      await expect(receipt).toContainText('通义千问 · ' + scenario)
      await expect(receipt).toContainText(expected)
      const current = await status(page)
      expect(current.research.cloud).toMatchObject({
        externalRequests: 0,
        spentFen: 0,
        localFallback: false,
      })
      expect(current.research.teams).toEqual(teams)
      expect(current.research.study).toEqual(study)
      expect(current.follow).toEqual(first.follow)
    }
    await expect(action(page, '新建独立测试')).toBeVisible()
    await expect(panel(page)).toContainText('原请求待核，不会重发')
    await tab(page, '通知演练').click()
    await expect(panel(page).locator('.pilot-status')).not.toContainText('已保存合成回执')
    await expect(action(page, '分步演练')).toHaveCount(0)
  } finally {
    await close()
  }
})

test('流式回执、跨月恢复、用量月报与费用试算不改变通道和历史', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('usage'))
  try {
    await resize(app, page, 1440, 900)
    await openPilot(page, '云端通道')
    const before = await status(page)
    await radio(page, 'DeepSeek').click()
    await radio(page, '正常响应').click()
    await radio(page, '通道测试').press('ArrowRight')
    await expect(radio(page, '流式回执')).toBeFocused()
    const data = panel(page).locator('.cloud-review')
    const choices = data.getByRole('combobox')
    await expect(data).toContainText('中断待核')
    await expect(data).toContainText('已核对用量待核')
    await expect(choices.locator('option')).toHaveCount(11)
    await choices.selectOption('complete')
    await expect(data).toContainText('270 tokens')
    await expect(data).toContainText('研究未达标')
    await choices.selectOption('identityOnly')
    await expect(data).toContainText('未发出')
    for (const p of ['DeepSeek', '通义千问']) {
      await radio(page, p).click()
      await expect(choices.locator('option')).toHaveCount(12)
      await expect(data).toContainText('200 tokens')
      await choices.selectOption('duplicate')
      await expect(data).toContainText('重复回执1 次')
      await expect(data).toContainText('470 tokens')
      await choices.selectOption('late')
      await expect(data).toContainText('仅核对用量')
    }
    await screen(page, 'cloud-stream')
    await radio(page, '跨月恢复').click()
    await expect(data).toContainText('仍有 3 笔待核')
    await expect(data).toContainText('146.00 元')
    await radio(page, '正文中断').click()
    await expect(data).toContainText('12 月已结算2.40 元')
    await expect(data).toContainText('忽略重复账单3 份')
    await radio(page, '用量月报').click()
    await expect(data).toContainText('待核 1 笔')
    await expect(data).toContainText('1.80 元')
    await data.locator('summary').click()
    await expect(data.locator('li')).toHaveCount(12)
    await expect(data.locator('li').nth(6)).toContainText('占用 1.00')
    await radio(page, '核对后').click()
    await expect(data).toContainText('已结算3.10 元')
    await expect(data).toContainText('其中失败费用1.00 元')
    await expect(data.locator('li').nth(6)).toContainText('0.75')
    await screen(page, 'cloud-usage')
    await resize(app, page, 426, 680)
    await contained(page)
    await radio(page, '费用试算').click()
    await expect(data).toContainText('84.25 元')
    await expect(data.locator('li')).toHaveCount(10)
    await contained(page)
    await choices.selectOption('1')
    await expect(data).toContainText('模拟超出3.46 元')
    await choices.selectOption('half')
    await expect(data).toContainText('186.87 元')
    await choices.selectOption('unquoted')
    await expect(data).toContainText('单价待核')
    await expect(data).not.toContainText('0.00 元/月')
    await choices.selectOption('metered')
    await expect(data).toContainText('904.70 元')
    await expect(data.locator('.cloud-recap > strong')).toBeInViewport()
    expect(
      await data.evaluate(
        root =>
          root.querySelector('.cloud-recap')!.getBoundingClientRect().bottom <=
          root.querySelector('.cloud-work')!.getBoundingClientRect().top,
      ),
    ).toBe(true)
    await contained(page)
    await screen(page, 'cloud-cost')
    await radio(page, '跨月恢复').click()
    await contained(page)
    await radio(page, '流式回执').click()
    await contained(page)
    await radio(page, '通道测试').click()
    await expect(radio(page, 'DeepSeek')).toBeChecked()
    await expect(radio(page, '正常响应')).toBeChecked()
    expect(await status(page)).toEqual(before)
  } finally {
    await close()
  }
})

test('岗位预检独立核对三路资格、版本和窗口，不会把缺席经理换成其他型号', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('routes'))
  try {
    await resize(app, page, 1440, 900)
    await openPilot(page, '云端通道')
    const before = await status(page)
    await radio(page, '资料权限').press('ArrowLeft')
    await expect(radio(page, '岗位预检')).toBeFocused()
    const area = panel(page).getByRole('region', { name: '云端岗位预检' })
    const option = area.getByRole('combobox', { name: '选择合成情景' })
    const seat = (id: string) => area.locator('[data-seat="' + id + '"]')
    await expect(option.locator('option')).toHaveCount(8)
    await expect(area.getByRole('list', { name: '各岗位预检结果' }).locator('li')).toHaveCount(11)
    await expect(area).toContainText('7 / 11 项通过预检')
    await expect(area).toContainText('13 − 8 − 1 = 4 格')
    await expect(seat('B')).toContainText('通过 · 2 格')
    await expect(seat('A')).toContainText('额度不足')
    await expect(seat('sort')).toContainText('额度不足')
    await contained(page)
    await screen(page, 'routes-desk')
    for (const scenario of ['missing', 'revision']) {
      await option.selectOption(scenario)
      await expect(seat('sort')).toContainText('改用 O-2')
      for (const name of ['comparison', 'A', 'B', 'D']) {
        await expect(seat(name)).toContainText(scenario === 'missing' ? '目录缺项' : '版本变更')
      }
      await expect(seat('director')).toContainText('通过 · 2 格')
    }
    await option.selectOption('prohibited')
    await expect(seat('C-counter')).toContainText('推理权待核')
    await expect(seat('D-counter')).toContainText('推理权待核')
    await expect(seat('C')).toContainText('通过 · 2 格')
    await expect(area).toContainText('9 / 11 项通过预检')
    await option.selectOption('normal')
    await expect(area).toContainText('11 / 11 项通过预检')
    await area.locator('summary').press('Enter')
    await expect(area.locator('details li')).toHaveCount(14)
    await expect(area.locator('details')).toContainText('未通过只读工具测试')
    await resize(app, page, 426, 680)
    await contained(page)
    await area.locator('summary').press('Enter')
    for (const scenario of ['switched', 'unknown', 'paused']) {
      await option.selectOption(scenario)
      await expect(area).toContainText('5 / 11 项通过预检')
      await expect(seat('B')).toContainText(
        scenario === 'switched' ? '新主机待核' : scenario === 'unknown' ? '余量未知' : '已暂停',
      )
      await expect(seat('C')).toContainText('DeepSeek · S-1')
      await expect(seat('C')).toContainText('通过 · 2 格')
      await contained(page)
    }
    await option.evaluate(el => el.scrollIntoView({ block: 'start' }))
    await screen(page, 'routes-small')
    await radio(page, '通道测试').click()
    expect(await status(page)).toEqual(before)
  } finally {
    await close()
  }
})

test('资料权限阻止把公告经工具续问，撤权或恢复副本后清理引用', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('scope'))
  try {
    await resize(app, page, 1440, 900)
    await openPilot(page, '云端通道')
    const before = await status(page)
    await radio(page, '通道测试').press('ArrowLeft')
    await expect(radio(page, '资料权限')).toBeFocused()
    const area = panel(page).locator('.cloud-review')
    const source = area.getByRole('combobox', { name: '选择一份合成资料' })
    await expect(area).toContainText('工具续问拦截')
    await expect(source.locator('option')).toHaveCount(7)
    for (const name of ['OpenAI', 'DeepSeek', '通义千问']) {
      await radio(page, name).click()
      for (const item of ['daily', 'text', 'tool-text', 'mixed-summary', 'quote-factor']) {
        await source.selectOption(item)
        await expect(area).toContainText('仅限本机阅读')
        await expect(area).toContainText('首次请求拦截')
        await expect(area).toContainText('云端摘要拦截')
        await expect(area).toContainText('本机允许 · 查看')
      }
      for (const item of ['synthetic-metrics', 'synthetic-recheck']) {
        await source.selectOption(item)
        await expect(area).toContainText('工具续问允许测试')
        await expect(area).toContainText('本机拦截 · 无')
      }
    }
    await source.selectOption('tool-text')
    await contained(page)
    await screen(page, 'rights-desk')
    await radio(page, '到期与撤权').click()
    await expect(area).toContainText('仍在排队1 项')
    await expect(area).toContainText('累计取消3 项')
    await radio(page, '撤回样本').click()
    await expect(area).toContainText('保留的引用0 份')
    await radio(page, '原队列').click()
    await expect(area).toContainText('仍在排队4 项')
    await resize(app, page, 426, 680)
    await radio(page, '恢复副本').click()
    await expect(area).toContainText('累计取消4 项')
    await expect(area).toContainText('仍有效的资料许可0 项')
    await contained(page)
    await area.locator('.cloud-recap').scrollIntoViewIfNeeded()
    await screen(page, 'rights-small')
    await radio(page, '按资料核对').click()
    await expect(source).toHaveValue('tool-text')
    await contained(page)
    await radio(page, '通道测试').click()
    expect(await status(page)).toEqual(before)
  } finally {
    await close()
  }
})

test('消息预览独立试验保留范围，两路单独处理撤权、断网与副本', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('watch'))
  try {
    await resize(app, page, 1440, 900)
    await openPilot(page, '通知演练')
    const entry = action(page, '试验保留范围')
    const view = panel(page).getByRole('region', { name: '风险与退出演练' })
    const phone = view.getByRole('article', { name: '手机保留范围' })
    const email = view.getByRole('article', { name: '邮件保留范围' })
    const retain = panel(page).getByRole('checkbox', { name: /邮件保留 TEST19|邮件保留TEST19/ })
    await entry.press('Enter')
    await expect(panel(page).getByRole('combobox', { name: '关注对象' })).toBeDisabled()
    await expect(view.locator('.mail-preview')).toHaveCount(2)
    await expect(view.locator('.mail-copy')).toHaveCount(0)
    await commit(page, subscription(page, '手机'))
    await commit(page, subscription(page, '邮件'))
    await commit(page, retain)
    const before = await status(page)
    await expect(phone).toContainText('10:05:12')
    await expect(email).toContainText('10:05:42')
    await radio(page, '按当前设置').press('ArrowRight')
    await expect(radio(page, '再取消团队')).toBeFocused()
    await expect(phone).toContainText('排队后撤权')
    await expect(phone.locator('.mail-copy')).toHaveCount(0)
    await expect(email).toContainText('依据失效')
    await expect(email).toContainText('不接收委托提醒')
    await screen(page, 'watch-revoke')
    await radio(page, '断网后恢复').click()
    await expect(view.locator('.mail-copy')).toHaveCount(0)
    await expect(email).toContainText('已过期')
    await radio(page, '方案退出').click()
    await expect(phone).toContainText('10:10:40')
    await expect(email).toContainText('10:11:10')
    await expect(view).not.toContainText(/1,400|20\.50|20\.44|700 股|https?:|@/)
    await screen(page, 'watch-late')
    await radio(page, '恢复副本').click()
    await expect(view.locator('.mail-copy')).toHaveCount(0)
    await expect(retain).toBeChecked()
    expect(await status(page)).toEqual(before)
    await commit(page, subscription(page, '邮件'))
    await radio(page, '按当前设置').click()
    await expect(email).toContainText('仅保留 TEST19')
    await expect(email).toContainText('10:09:40')
    await resize(app, page, 426, 680)
    await email.scrollIntoViewIfNeeded()
    await contained(page)
    await screen(page, 'watch-small')
    await commit(page, retain)
    await expect(email.locator('.mail-copy')).toHaveCount(0)
    await expect(phone).toContainText('10:09:10')
    await action(page, '返回 B 队委托').press('Enter')
    await expect(entry).toBeFocused()
    await expect(action(page, '分步演练')).toBeEnabled()
    const final = await status(page)
    expect(final.follow.timeline).toEqual([])
    expect(final.follow.firstConfirmedAt).toBeNull()
    expect(final.follow.externalSends).toBe(0)
  } finally {
    await close()
  }
})

test('消息预览核对两路收件、跨轮订阅与更正，未确认时不出现正文', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('mailboxes'))
  try {
    await resize(app, page, 1440, 900)
    await openPilot(page, '通知演练')
    await commit(page, subscription(page, '手机'))
    await commit(page, subscription(page, '邮件'))
    await commit(page, '分步演练')
    const preview = radio(page, '消息预览')
    const region = panel(page).getByRole('region', { name: '本轮消息预览' })
    const phone = region.getByRole('article', { name: '手机简讯' })
    const mail = region.getByRole('article', { name: '邮件通知' })
    await radio(page, '延迟对照').press('ArrowRight')
    await expect(preview).toBeFocused()
    await expect(region.locator('.mail-copy')).toHaveCount(0)
    await expect(mail).toContainText('仅排队')
    await commit(page, '手机 · 确认送达')
    await commit(page, '邮件 · 模拟受理')
    await expect(phone).toContainText('已确认送达 · 09:30:10')
    await expect(phone).toContainText('当时尚未成交')
    await expect(mail).toContainText('还没有送达凭据')
    await expect(mail.locator('.mail-copy')).toHaveCount(0)
    await commit(page, '邮件 · 标为未知')
    await expect(mail).toContainText('结果未知')
    await commit(page, '邮件 · 核实已送达')
    await expect(mail).toContainText('无法证明已读')
    await expect(mail).toContainText('09:30:40')
    await expect(region).not.toContainText(/1,400|20\.50|20\.44|700 股|https?:|@/)
    await region.scrollIntoViewIfNeeded()
    await screen(page, 'notices-both')
    await commit(page, '模拟成交并撤销余量')
    await expect(preview).toBeChecked()
    await expect(phone).toContainText('已撤销余量')
    await expect(mail).toContainText('两笔模拟成交')
    await expect(region).not.toContainText('委托生效')
    const retain = panel(page).getByRole('checkbox', { name: /邮件保留 TEST19|邮件保留TEST19/ })
    await commit(page, retain)
    await commit(page, subscription(page, '邮件'))
    await expect(mail).toContainText('仅保留 TEST19 的风险与退出提醒')
    await expect(mail.locator('.mail-copy')).toHaveCount(0)
    await commit(page, '更正记录')
    await expect(phone).toContainText('更正 B1-C1')
    await expect(phone).toContainText('第 2 版')
    await expect(phone).toContainText('09:56:10')
    await expect(mail).not.toContainText('B1-C1')
    await region.scrollIntoViewIfNeeded()
    await screen(page, 'notices-correct')
    await commit(page, subscription(page, '邮件'))
    await expect(mail).toContainText('下轮生效')
    await expect(mail.locator('.mail-copy')).toHaveCount(0)
    const state = await status(page)
    await action(page, '查看最新事件依据').press('Enter')
    await expect(radio(page, '事件与回执')).toBeChecked()
    const details = panel(page).locator('.pilot-events > li:last-child details')
    await expect(details.locator('summary')).toBeFocused()
    await expect(details).toContainText('原事件 B1-C1')
    await preview.click()
    expect(await status(page)).toEqual(state)
    await commit(page, '分步演练')
    await commit(page, '模拟过期')
    await commit(page, '更正记录')
    await preview.click()
    await expect(mail).toContainText('更正 B2-X1')
    await expect(region).not.toContainText('B1-C1')
    await resize(app, page, 426, 680)
    await contained(page)
    await mail.scrollIntoViewIfNeeded()
    await screen(page, 'notices-small')
    expect((await status(page)).follow.externalSends).toBe(0)
  } finally {
    await close()
  }
})

test('两路订阅与各队独立，一键回放展示逐笔成交、撤单、更正和送达延迟阶梯', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('play'))
  try {
    await resize(app, page, 1440, 900)
    await expect(home(page)).toBeVisible()
    const input = await search(page, '测试收件箱')
    await input.press('Enter')
    await expect(tab(page, '通知演练')).toBeFocused()
    await expect(record(page)).toHaveText('记录 0')
    const owner = panel(page).getByRole('combobox', { name: '关注对象' })
    await owner.selectOption('A')
    await commit(page, subscription(page, '邮件', 'A 队'))
    await expect(action(page, '一键回放')).toHaveCount(0)
    await action(page, '回到 B 队设置').click()
    await expect(subscription(page, '邮件')).not.toBeChecked()
    await commit(page, subscription(page, '手机'))
    await commit(page, subscription(page, '邮件'))
    await expect(subscription(page, '手机')).toBeChecked()
    await expect(subscription(page, '邮件')).toBeChecked()
    await commit(page, '一键回放')
    const fill = page.getByTestId('pilot-fill')
    await expect(fill.locator('b')).toHaveText(['700', '700', '0', '20.44'])
    await expect(panel(page)).toContainText('模拟买入 1,400 股')
    await expect(panel(page)).toContainText('委托首次确认送达 09:30:10')
    await expect(radio(page, '延迟对照')).toBeChecked()
    const delays = panel(page).getByRole('table', { name: '延迟后的首条合格卖一报价' })
    await expect(delays.locator('tbody tr')).toHaveCount(5)
    await expect(delays.locator('tr td:nth-child(4)')).toHaveText([
      '20.40',
      '20.45',
      '20.36',
      '20.48',
      '—',
    ])
    await expect(delays.locator('tr td:last-child')).toHaveText(['0.00', '+0.05', '−0.04', '+0.08', '—'])
    await expect(delays.locator('tr').last()).toContainText('计划已失效')
    await expect(delays.locator('tr').last()).toContainText('10:00:10')
    await contained(page)
    await screen(page, 'p19-delay')
    await radio(page, '事件与回执').click()
    const timeline = panel(page).getByRole('list', { name: 'B 队模拟事件' })
    await expect(timeline.getByRole('listitem')).toHaveCount(5)
    await expect(timeline).toContainText('300 股 × 20.40 元')
    await expect(timeline).toContainText('400 股 × 20.47 元')
    await expect(timeline).toContainText('未成交的 700 股已撤销')
    await commit(page, subscription(page, '邮件'))
    await commit(page, '更正记录')
    const correction = timeline.getByRole('listitem').last()
    await expect(correction).toContainText('更正 · 第 2 版')
    await expect(correction).toContainText('手机 · 已确认送达')
    await expect(correction).not.toContainText('邮件 ·')
    await correction.getByText('查看事件与投递明细').click()
    await expect(correction).toContainText('原事件 B1-C1')
    await expect(fill.locator('b')).toHaveText(['700', '700', '0', '20.44'])
    await expect(action(page, '更正记录')).toHaveCount(0)
    const current = await status(page)
    expect(current.follow).toMatchObject({ phase: 'corrected', run: 1, externalSends: 0 })
    expect(current.follow.subscriptions.filter(s => s.subscribed).map(s => s.team)).toEqual(['B', 'A'])
    expect(current.research.study.orderCount).toBe(0)
    expect(current.research.cloud.requests).toBe(0)
    await page.keyboard.press('Escape')
    await expect(input).toBeFocused()
    await page.keyboard.press('Escape')
    await openPilot(page, '通知演练')
    await expect(timeline.getByRole('listitem')).toHaveCount(6)
    expect(await status(page)).toEqual(current)
  } finally {
    await close()
  }
})

test('分步演练分清受理和确认，仅失败渠道可重试，停用再订阅不会复活旧投递', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('steps'))
  try {
    await resize(app, page, 1440, 900)
    await openPilot(page, '通知演练')
    await commit(page, subscription(page, '手机'))
    await commit(page, subscription(page, '邮件'))
    await commit(page, '分步演练')
    const phone = panel(page).getByRole('group', { name: '手机投递状态' })
    const mail = panel(page).getByRole('group', { name: '邮件投递状态' })
    await expect(phone).toContainText('已排队')
    await expect(mail).toContainText('已排队')
    await expect(action(page, '一键回放')).toHaveCount(0)
    await commit(page, '手机 · 模拟受理')
    await expect(phone).toContainText('已受理')
    await expect(phone).toBeFocused()
    await commit(page, '手机 · 标为未知')
    await expect(phone).toContainText('结果未知')
    await expect(action(page, '手机 · 重试')).toHaveCount(0)
    await commit(page, '邮件 · 模拟失败')
    await expect(mail).toContainText('投递失败')
    await expect(action(page, '邮件 · 重试')).toBeEnabled()
    await expect(panel(page)).toContainText('委托送达未证实')
    expect((await status(page)).follow.firstConfirmedAt).toBeNull()
    await screen(page, 'p19-inbox')
    await radio(page, '延迟对照').click()
    await expect(panel(page).locator('.pilot-delays tbody tr').nth(1)).toContainText('送达未证实')
    await commit(page, '邮件 · 重试')
    await expect(mail).toContainText('已排队')
    await expect(phone).toContainText('结果未知')
    await commit(page, '邮件 · 确认送达')
    await expect(mail).toContainText('尝试 2 次')
    await expect(mail).toContainText('09:31:40')
    await commit(page, '手机 · 核实已送达')
    await expect(phone).toContainText('尝试 1 次')
    await expect(panel(page)).toContainText('委托首次确认送达 09:30:10')
    await commit(page, '模拟成交并撤销余量')
    await expect(page.getByTestId('pilot-fill').locator('b')).toHaveText(['700', '700', '0', '20.44'])
    await commit(page, '分步演练')
    await expect(panel(page)).toContainText('委托送达未证实')
    const retain = panel(page).getByRole('checkbox', { name: /手机保留 TEST19|手机保留TEST19/ })
    await commit(page, retain)
    await commit(page, subscription(page, '手机'))
    await expect(retain).toBeChecked()
    await expect(phone).toContainText('已撤权')
    await expect(phone.getByRole('button')).toHaveCount(0)
    await commit(page, subscription(page, '手机'))
    await expect(phone).toContainText('已撤权')
    await expect(phone.getByRole('button')).toHaveCount(0)
    await commit(page, '模拟过期')
    await expect(page.getByTestId('pilot-fill').locator('b')).toHaveText(['0', '1,400', '0', '—'])
    const order = panel(page).locator('.pilot-events li[data-kind="order"]')
    await expect(order).toContainText('邮件 · 已过期')
    await expect(order).toContainText('手机 · 已撤权')
    await expect(panel(page)).toContainText('委托送达未证实')
    const stop = action(page, '全部停用')
    await stop.click()
    const confirmation = page.getByRole('dialog', { name: '停用全部测试订阅？' })
    await expect(confirmation.getByRole('button', { name: '取消' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(stop).toBeFocused()
    await expect(subscription(page, '邮件')).toBeChecked()
    await stop.click()
    await confirmation.getByRole('button', { name: '确认全部停用' }).click()
    await expect(stop).toBeDisabled()
    await expect(subscription(page, '手机')).not.toBeChecked()
    await expect(subscription(page, '邮件')).not.toBeChecked()
    await expect(retain).not.toBeChecked()
    const state = await status(page)
    expect(state.follow.subscriptions.every(s => !s.subscribed && !s.retained)).toBe(true)
    expect(state.follow.externalSends).toBe(0)
    expect(state.follow.phase).toBe('expired')
  } finally {
    await close()
  }
})

// A second writer in this temporary library advances the journal independently of the sheet.
async function advanceElsewhere(page: Page, steps = 1) {
  return page.evaluate(async times => {
    let state = await window.guanchao.pilot()
    for (let step = 0; step < times; step++) {
      const { database, scope, revision } = state
      const item = state.follow.subscriptions.find(s => s.team === 'A' && s.channel === 'email')!
      state = await window.guanchao.pilotCommand({
        database,
        scope,
        revision,
        operation: crypto.randomUUID(),
        action: item.subscribed ? 'unsubscribe' : 'subscribe',
        team: item.team,
        channel: item.channel,
      })
    }
    return state.revision
  }, steps)
}

test('新回执使旧操作停下，记录可翻页，历史不允许改动，返回当前重新读取', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('archive'))
  try {
    await resize(app, page, 1440, 900)
    await openPilot(page, '云端通道')
    await action(page, '操作记录').click()
    await expect(history(page)).toContainText('暂无操作记录')
    await page.keyboard.press('Escape')
    await expect(action(page, '操作记录')).toBeFocused()
    await radio(page, 'DeepSeek').click()
    await radio(page, '正常响应').click()
    await commit(page, '运行通道测试')
    await tab(page, '通知演练').click()
    await commit(page, subscription(page, '手机'))
    await commit(page, '分步演练')
    await commit(page, '手机 · 模拟失败')
    await commit(page, '模拟过期')
    await tab(page, '云端通道').click()
    await radio(page, '通义千问').click()
    await radio(page, '额度不足').click()
    await commit(page, '运行通道测试')
    await tab(page, '通知演练').click()
    const latest = await advanceElsewhere(page, 18)
    expect(latest).toBe(24)
    await subscription(page, '邮件').click()
    await expect(panel(page).getByRole('alert')).toContainText('操作不会自动重发')
    await expect(subscription(page, '邮件')).toBeDisabled()
    await expect(subscription(page, '邮件')).not.toBeChecked()
    await expect(action(page, '一键回放')).toBeDisabled()
    await action(page, '重新读取').click()
    await expect(record(page)).toHaveText('记录 24')
    await expect(subscription(page, '邮件')).toBeEnabled()
    await action(page, '操作记录').click()
    const list = history(page).getByRole('listitem')
    const newer = history(page).getByRole('button', { name: '较新记录' })
    const older = history(page).getByRole('button', { name: '较早记录' })
    await expect(list).toHaveCount(20)
    await expect(list.first()).toContainText('记录 24')
    await expect(list.first()).toContainText('A 队 · 邮件')
    await expect(list.last()).toContainText('记录 5')
    await expect(newer).toBeDisabled()
    await older.click()
    await expect(list).toHaveCount(4)
    await expect(list.first()).toContainText('记录 4')
    await expect(list.first().getByRole('button')).toBeFocused()
    await expect(older).toBeDisabled()
    await newer.click()
    await expect(list).toHaveCount(20)
    await older.click()
    await expect(list.last()).toContainText('记录 1 · 通道测试')
    await expect(list.last()).toContainText('DeepSeek · 正常')
    await screen(page, 'p19-archive')
    await list.last().getByRole('button').press('Enter')
    const banner = panel(page).locator('.pilot-history')
    await expect(banner).toContainText('历史记录 1 · 只读')
    await expect(tab(page, '云端通道')).toBeFocused()
    await expect(radio(page, '用量月报')).toHaveCount(0)
    await expect(panel(page)).toContainText('DeepSeek · 正常响应')
    await expect(action(page, '运行通道测试')).toHaveCount(0)
    await tab(page, '模拟月报').click()
    await expect(panel(page)).toContainText('历史记录 1 已保留')
    await action(page, '项目开销').click()
    await expect(panel(page).getByRole('region', { name: '项目开销试算' })).toBeVisible()
    await expect(radio(page, '本机自填')).toHaveCount(0)
    await action(page, '返回送达对照').click()
    await radio(page, '5 分钟').click()
    await tab(page, '云端通道').click()
    await expect(banner).toContainText('历史记录 1 · 只读')
    await expect(panel(page)).toContainText('DeepSeek · 正常响应')
    await expect(action(page, '运行通道测试')).toHaveCount(0)
    await tab(page, '团队隔离').click()
    await expect(panel(page).locator('details.pilot-resources')).toHaveCount(0)
    await tab(page, '通知演练').click()
    await expect(subscription(page, '手机')).toBeDisabled()
    await expect(subscription(page, '手机')).not.toBeChecked()
    await expect(action(page, '全部停用')).toHaveCount(0)
    await action(page, '操作记录').click()
    await older.click()
    await list.first().getByRole('button').click()
    await expect(banner).toContainText('历史记录 4 · 只读')
    await expect(radio(page, '消息预览')).toHaveCount(0)
    await expect(action(page, '试验保留范围')).toHaveCount(0)
    await expect(subscription(page, '手机')).toBeChecked()
    await expect(subscription(page, '手机')).toBeDisabled()
    await expect(panel(page).locator('.pilot-inbox')).toContainText('投递失败')
    await expect(action(page, '手机 · 重试')).toHaveCount(0)
    await expect(action(page, '模拟过期')).toHaveCount(0)
    await expect(action(page, '重新读取')).toHaveCount(0)
    await screen(page, 'p19-history')
    await tab(page, 'B 队实验').click()
    await expect(banner).toContainText('历史记录 4 · 只读')
    expect((await status(page)).revision).toBe(latest)
    expect(await advanceElsewhere(page)).toBe(25)
    await action(page, '返回当前').click()
    await expect(tab(page, '通知演练')).toBeFocused()
    await expect(record(page)).toHaveText('记录 25')
    await expect(subscription(page, '手机')).toBeEnabled()
    await expect(action(page, '一键回放')).toBeEnabled()
    await expect(panel(page)).toContainText('已过期')
    await tab(page, '云端通道').click()
    await expect(panel(page)).toContainText('通义千问 · 额度不足')
    await expect(action(page, '运行通道测试')).toBeEnabled()
    expect((await status(page)).revision).toBe(25)
  } finally {
    await close()
  }
  const reopened = await launch(info.outputPath('archive'))
  try {
    await openPilot(reopened.page, '通知演练')
    await expect(record(reopened.page)).toHaveText('记录 25')
    await expect(subscription(reopened.page, '手机')).toBeChecked()
    await expect(subscription(reopened.page, '邮件')).not.toBeChecked()
    await expect(panel(reopened.page)).toContainText('已过期')
    await tab(reopened.page, '云端通道').click()
    await expect(panel(reopened.page)).toContainText('通义千问 · 额度不足')
    const previous = await reopened.page.evaluate(() => window.guanchao.pilotAt(4))
    expect(previous.follow.phase).toBe('active')
    expect(previous.follow.actions).toEqual([])
  } finally {
    await reopened.close()
  }
})

test('深色 130% 小窗可使用总监复核、模拟月报、其他四个分区、延迟对照和只读档案', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('compact'))
  try {
    await expect(home(page)).toBeVisible()
    await page.keyboard.press('Control+,')
    await page.getByRole('radio', { name: '深色' }).click()
    await page.getByRole('radio', { name: '130%' }).click()
    await page.keyboard.press('Escape')
    await resize(app, page, 426, 680)
    await openPilot(page)
    await screen(page, 'p19-compact')
    await contained(page)
    await action(page, '近 30 天 · 查看独立盲样').click()
    await expect(panel(page).locator('.blind-detail')).toContainText('N006')
    await contained(page)
    await panel(page).locator('.blind-detail').scrollIntoViewIfNeeded()
    await screen(page, 'blind-narrow')
    await action(page, '返回 B 队六例').click()
    for (const label of ['样本明细', '成本拆解']) {
      await radio(page, label).click()
      await contained(page)
    }
    await tab(page, '团队隔离').click()
    await contained(page)
    await tab(page, '云端通道').click()
    await contained(page)
    await radio(page, '正常响应').click()
    await commit(page, '运行通道测试')
    await expect(panel(page).locator('.pilot-receipt')).toBeFocused()
    await expect(panel(page).locator('.pilot-receipt-head')).toBeInViewport()
    await tab(page, '总监复核').click()
    const chief = panel(page).getByRole('region', { name: '总监复核演练' })
    await expect(chief).toContainText('沿用原配置')
    await contained(page)
    await chief.getByRole('table', { name: '组合比例' }).scrollIntoViewIfNeeded()
    await screen(page, 'chief-compact')
    await chief.locator('summary').click()
    await contained(page)
    await chief.getByRole('combobox').selectOption('chief_revoked')
    await expect(chief).toContainText('冻结常规再平衡')
    await contained(page)
    await tab(page, '模拟月报').click()
    await expect(panel(page).getByTestId('month-net')).toHaveText('100,394.90')
    await contained(page)
    await screen(page, 'month-compact')
    await radio(page, '30 分钟').click()
    await contained(page)
    for (const width of [960, 780, 598, 470, 426]) {
      await resize(app, page, width, 680)
      await contained(page)
      await expect
        .poll(() =>
          panel(page)
            .locator('.month-duration')
            .evaluateAll(
              nodes =>
                nodes.length === 2 &&
                nodes.every(
                  node => node.getClientRects().length === 1 && node.scrollWidth <= node.clientWidth + 1,
                ),
            ),
        )
        .toBe(true)
    }
    await panel(page).getByRole('region', { name: '模拟卖出' }).scrollIntoViewIfNeeded()
    await screen(page, 'month-expired')
    await panel(page).locator('.month-ledger summary').click()
    await contained(page)
    await tab(page, '通知演练').click()
    await contained(page)
    await commit(page, subscription(page, '手机'))
    await action(page, '查看 B 队委托').press('Enter')
    await expect(panel(page).getByRole('group', { name: '委托状态' })).toBeFocused()
    await commit(page, '一键回放')
    await expect(radio(page, '延迟对照')).toBeChecked()
    await contained(page)
    const last = panel(page).getByText('计划已失效', { exact: true })
    await last.scrollIntoViewIfNeeded()
    await expect(last).toBeInViewport()
    await action(page, '操作记录').click()
    const entry = history(page).getByRole('listitem').first().getByRole('button')
    await expect(entry).toBeFocused()
    await entry.press('Enter')
    await expect(panel(page).locator('.pilot-history')).toContainText('历史记录 3')
    await contained(page)
    await expect(action(page, '返回当前')).toBeInViewport()
    await resize(app, page, 780, 720)
    await contained(page)
    await action(page, '返回当前').click()
    await expect(record(page)).toHaveText('记录 3')
    await contained(page)
  } finally {
    await close()
  }
})

test('团队配额和工具验证需手动运行，结果独立于云端回执和操作记录', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('resources'))
  try {
    await resize(app, page, 1440, 900)
    await expect(home(page)).toBeVisible()
    const searchText = await search(page, '配额与工具验证')
    await searchText.press('Enter')
    await expect(tab(page, '团队隔离')).toBeFocused()
    const check = panel(page).locator('details.pilot-resources')
    const summary = check.locator('summary')
    const run = action(page, '运行配额与工具验证')
    const result = panel(page).getByRole('region', { name: '配额与工具验证结果' })
    await expect(summary).toBeVisible()
    await expect(run).toBeHidden()
    const before = await status(page)
    await summary.press('Enter')
    await expect(run).toBeVisible()
    await expect(result).toHaveCount(0)
    await run.press('Enter')
    await expect(result).toBeVisible({ timeout: 20_000 })
    for (const fragment of [
      '共 100 次',
      'E 队从机动额度获配10 次',
      '35 → 25 次',
      '45 → 45 次',
      '并发上限2 个任务',
      '运行 2 排队 2',
      '完成 1 取消 1 失败 1 待核 1',
      '25.00%',
      '已拦截自定义代码、联网、写入、输入超出内存上限、超时',
      '实际外发 0 次',
      '实际扣费 0.00 元',
    ])
      await expect(result).toContainText(fragment)
    await expect(panel(page)).toContainText('未启用生产沙箱')
    await expect(run).toBeEnabled()
    await contained(page)
    await expect(result.getByText('实际外发 0 次')).toBeInViewport()
    await screen(page, 'p19-resources')
    await resize(app, page, 426, 680)
    await contained(page)
    expect(await status(page)).toEqual(before)
    expect(await page.evaluate(() => window.guanchao.pilotArchive())).toMatchObject({
      entries: [],
      before: null,
    })
  } finally {
    await close()
  }
})

test('自研工具保留两项失败，逐笔复核与停用不改历史或演练账本', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('tool-review'))
  try {
    await resize(app, page, 1440, 940)
    await home(page).click()
    const revision = (await status(page)).revision
    const entry = panel(page).getByRole('button', { name: /自研工具/ })
    await entry.press('Enter')
    const sheet = page.getByRole('dialog', { name: '自研工具 · 成交冲击估算' })
    const select = (name: string) => sheet.getByRole('radio', { name })
    const button = (name: string) => sheet.getByRole('button', { name, exact: true })
    const fit = async () =>
      expect(
        await sheet.locator('.sheet-body').evaluate(el => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1)
    await expect(sheet.getByRole('figure')).toContainText('−0.50')
    await expect(sheet.getByRole('figure')).toContainText('−0.03')
    const readable = async () => {
      await fit()
      expect(
        await sheet.locator('.impact-bars > span:visible,.impact-plot b').evaluateAll(
          nodes =>
            nodes.length >= 5 &&
            nodes.every(n => {
              const box = n.getBoundingClientRect()
              const limit = n.closest('figure')!.getBoundingClientRect()
              const caption = n.parentElement?.querySelector('.impact-caption')?.getBoundingClientRect()
              return (
                box.left >= limit.left &&
                box.right <= limit.right &&
                box.height < parseFloat(getComputedStyle(n).lineHeight) * 1.25 &&
                (!caption || box.bottom < caption.top)
              )
            }),
        ),
      ).toBe(true)
    }
    await expect(sheet).toContainText('12 / 14')
    await expect(sheet).toContainText('+0.02 个百分点')
    await readable()
    await screen(page, 'impact-desk')
    await select('误差与版本').press('ArrowRight')
    await expect(select('代码与测试')).toBeChecked()
    await expect(sheet.getByRole('table').locator('tbody tr')).toHaveCount(14)
    await expect(sheet.getByRole('table').getByText(/失败/)).toHaveCount(2)
    await expect(sheet.getByRole('table')).toContainText('除以零')
    await resize(app, page, 426, 680)
    await fit()
    await select('误差与版本').click()
    await readable()
    await screen(page, 'impact-bars')
    await select('逐笔复核').click()
    await expect(sheet.getByRole('status')).toContainText('T05')
    await expect(sheet.getByRole('table')).toContainText('−0.40')
    await button('T06').press('Enter')
    await expect(sheet.getByRole('status')).toContainText('模拟卖出')
    await expect(sheet.getByRole('table')).toContainText('−0.18')
    await fit()
    await screen(page, 'impact-small')
    await select('用途与停用').click()
    await expect(button('运行本笔')).toBeDisabled()
    await button('试算排队').click()
    await expect(button('研究排队')).toBeDisabled()
    await button('运行本笔').click()
    await expect(sheet.getByRole('status')).toContainText('估算 0.94%')
    await sheet.getByRole('combobox').selectOption({ label: 'T01' })
    await button('研究排队').click()
    await expect(sheet.getByRole('status')).toContainText('T01 · 研究待执行')
    await button('停用本次工具').click()
    await expect(sheet.getByRole('status')).toContainText('已撤销等待中的第 2 笔')
    await expect(button('运行本笔')).toBeDisabled()
    await expect(button('试算排队')).toBeDisabled()
    await fit()
    await page.keyboard.press('Escape')
    await expect(entry).toBeFocused()
    await tab(page, '团队隔离').click()
    await tab(page, 'B 队实验').click()
    await expect(entry).toContainText('已停用')
    await entry.click()
    await select('用途与停用').click()
    await expect(button('研究排队')).toBeDisabled()
    await select('运行限制').click()
    await expect(button('核对本机运行限制')).toBeDisabled()
    await select('代码与测试').click()
    await expect(sheet.getByRole('table')).toContainText('除以零')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await home(page).click()
    await expect(entry).toHaveText('自研工具')
    expect((await status(page)).revision).toBe(revision)
  } finally {
    await close()
  }
})

test('岗位预检后的额度预留可跨短期窗口核对待核量，重开与停止无重复支出', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('holds'))
  try {
    await resize(app, page, 1440, 900)
    await openPilot(page, '云端通道')
    const before = await status(page)
    await radio(page, '岗位预检').press('ArrowLeft')
    await expect(radio(page, '额度预留')).toBeFocused()
    const box = panel(page).getByRole('region', { name: '云端额度预留' })
    const timeline = box.getByRole('slider', { name: '切换预留步骤' })
    const stage = box.getByRole('combobox', { name: '套餐演练进度' })
    await expect(stage.locator('option')).toHaveCount(7)
    await expect(stage).toHaveValue('3')
    await expect(box).toContainText('0 / 0 / 4 格')
    await expect(box).toContainText('并发已满')
    await expect(box.locator('.hold-meter [data-tag="unknown"]')).toHaveCount(4)
    await contained(page)
    await screen(page, 'holds-desk')
    await timeline.press('ArrowRight')
    await expect(stage).toHaveValue('4')
    await expect(box.getByRole('status')).toContainText('12 − 0 − 4 = 8 格')
    await expect(box.getByRole('status')).toContainText('12 − 1 − 4 = 7 格')
    await timeline.press('ArrowRight')
    await expect(box).toContainText('0 / 0 / 2 格')
    await expect(box).toContainText('1 / 2 席')
    await timeline.press('End')
    await expect(box).toContainText('已停止')
    await expect(box).toContainText('12 − 4 − 0 = 8 格')
    await timeline.press('Home')
    await expect(box).toContainText('10 / 0 / 0 格')
    await expect(box).toContainText('总监、B 队、A 队')
    await stage.selectOption('2')
    await expect(timeline).toHaveValue('2')
    await expect(box).toContainText('4 / 2 / 2 格')
    await resize(app, page, 426, 680)
    await box.locator('summary').press('Enter')
    await expect(box.locator('details')).toContainText('重试新增 0 份')
    await expect(box.locator('details')).toContainText('C 队经理与四个反方')
    await contained(page)
    await box.locator('.hold-track').evaluate(el => el.scrollIntoView({ block: 'start' }))
    await screen(page, 'holds-small')
    await radio(page, '通道测试').click()
    expect(await status(page)).toEqual(before)
  } finally {
    await close()
  }
})

test('模拟月报多股冻结按顺序检查资金、撤单和当日新增', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('shared-book'))
  try {
    await resize(app, page, 1440, 1000)
    await openPilot(page, '模拟月报')
    const before = await status(page)
    const storage = () => page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
    const initial = await storage()
    await action(page, '多股冻结').press('Enter')
    const root = panel(page).getByRole('region', { name: '多股冻结', exact: true })
    const step = root.getByRole('slider', { name: '事件进度' })
    const title = root.locator('.qr-sb-title')
    const balance = root.locator('.qr-sb-sum')
    await expect(title).toHaveText('B1 买入乙 · 可用现金不足')
    await expect(balance).toContainText('10,410.83')
    await visiblePilotControls(page)
    await screen(page, 'shared-desk')
    const first = root.getByRole('combobox', { name: '同秒先申请' })
    await first.selectOption('B1')
    await expect(title).toHaveText('A1 买入甲 · 可用现金不足')
    await expect(balance).toContainText('10,700.92')
    await first.selectOption('A1')
    await action(page, '申请撤单').click()
    await expect(balance).toContainText('27,544.14')
    await action(page, '撤单中成交').click()
    await expect(root.locator('.qr-sb-reason')).toContainText('等待撤单确认时成交 100 股')
    await resize(app, page, 440, 780)
    await root.locator('.qr-sb-transaction').evaluate(n => n.scrollIntoView({ block: 'start' }))
    expect(await root.evaluate(n => n.scrollWidth - n.clientWidth)).toBeLessThanOrEqual(1)
    await visiblePilotControls(page)
    await screen(page, 'shared-compact')
    await action(page, '确认解冻').click()
    await expect(balance).toContainText('34,956.36')
    await step.press('ArrowRight')
    await expect(title).toContainText('第 12 笔')
    await step.press('End')
    await expect(root.locator('.qr-sb-reason')).toContainText('不能再卖一手')
    await root.getByText('差额来自哪几笔？', { exact: true }).click()
    await expect(root.locator('.qr-sb-delta')).toContainText('−132.03')
    await root.getByRole('combobox', { name: '提醒渠道' }).selectOption('email')
    await expect(root.locator('.qr-sb-orders')).toContainText('无送达凭证')
    await action(page, '返回送达对照').click()
    await expect(root).toHaveCount(0)
    expect(await storage()).toBe(initial)
    expect(await status(page)).toEqual(before)
  } finally {
    await close()
  }
})

test('模拟月报中的季度复盘保留超限结果，切换后不留个人记录', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('quarter'))
  try {
    await resize(app, page, 1440, 1000)
    await openPilot(page, '模拟月报')
    const before = await status(page)
    const storage = () => page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
    const initial = await storage()
    const open = action(page, '季度复盘')
    await open.press('Enter')
    const area = panel(page).getByRole('region', { name: '季度复盘', exact: true })
    const key = area.getByRole('combobox', { name: '复盘账户' })
    const mode = area.getByRole('combobox', { name: '延迟路径' })
    const slider = area.getByRole('slider', { name: '季度收盘位置' })
    const top = area.locator('.qr-outcome')
    const line = area.locator('.qr-mark')
    const day = area.locator('.qr-point')
    await expect(top).toContainText('43.29%')
    await expect(top).toContainText('24 / 31')
    await expect(top).toContainText('2026-10-26')
    await expect(area.locator('[data-book="ME"]')).toBeDisabled()
    await expect(area.locator('.qr-net')).toHaveCount(0)
    await expect(action(page, '返回送达对照')).toBeFocused()
    await key.selectOption('B30')
    await expect(line).toContainText('2026-10-20')
    await expect(top).toContainText('54.29%')
    await slider.press('Home')
    await slider.press('ArrowRight')
    await expect(day).toContainText('手机起算 10:00:07')
    await expect(day).toContainText('邮件09:30:30 送达')
    await expect(line).toContainText('2026-10-08')
    await mode.selectOption('phone')
    await expect(key).toHaveValue('B30')
    await key.selectOption('B1')
    await expect(area.locator('.qr-net')).toContainText('−2,656.38')
    await mode.selectOption('both')
    await key.selectOption('B')
    await expect(top).toContainText('−1,469.74')
    await area.locator('.qr-top').evaluate(x => x.scrollIntoView({ block: 'start' }))
    await visiblePilotControls(page)
    await screen(page, 'quarter-desk')
    await resize(app, page, 440, 740)
    await expect(top).toContainText('−1,469.74')
    await area.locator('.qr-top').evaluate(x => x.scrollIntoView({ block: 'start' }))
    await visiblePilotControls(page)
    expect(await area.evaluate(root => root.scrollWidth - root.clientWidth)).toBeLessThanOrEqual(1)
    await screen(page, 'quarter-compact')
    await action(page, '买前仓位检查').click()
    await expect(day).toContainText('原可买 1500 股，检查后 600 股')
    await area.locator('[data-policy="upper"]').click()
    await expect(day).toContainText('检查后 200 股')
    await area.locator('.qr-cap-options').evaluate(x => x.scrollIntoView({ block: 'start' }))
    await visiblePilotControls(page)
    expect(await area.evaluate(root => root.scrollWidth - root.clientWidth)).toBeLessThanOrEqual(1)
    await screen(page, 'cap-compact')
    await resize(app, page, 1440, 1000)
    await area.getByRole('combobox', { name: '买卖计划' }).selectOption('buys')
    await area.locator('[data-policy="block"]').click()
    await action(page, '首次收盘超限').click()
    await expect(line).toContainText('2026-12-10 · 无计划')
    await expect(day).toContainText('35.00399%，超过上限 8.0460 元')
    await area.locator('.qr-results').evaluate(x => x.scrollIntoView({ block: 'start' }))
    await visiblePilotControls(page)
    await screen(page, 'cap-desk')
    await action(page, '用本机记录').click()
    await expect(area.locator('.qr-cap-option')).toHaveCount(0)
    await expect(action(page, '买前仓位检查')).toBeHidden()
    await resize(app, page, 440, 740)
    await expect(top).toHaveCount(0)
    const raw =
      'period,day,book,equity_yuan,holding_yuan,fee_yuan,plans,filled\n2025Q1,OPEN,ME,234567,,,,\n2025Q1,2025-01-02,ME,234568,20000,0,0,0'
    await area
      .locator('input[type=file]')
      .first()
      .setInputFiles({ name: 'hidden-1311.csv', mimeType: 'text/csv', buffer: Buffer.from(raw) })
    await expect(top).toContainText('234,567.00')
    await expect(top).toContainText('完整日结 1 /')
    await expect(area).not.toContainText('hidden-1311')
    await expect(area.locator('.qr-net')).toHaveCount(0)
    await action(page, '返回送达对照').press('Enter')
    await expect(open).toBeFocused()
    await open.press('Enter')
    await action(page, '用本机记录').click()
    await expect(area).not.toContainText('234,567.00')
    await expect(top).toHaveCount(0)
    expect(await status(page)).toEqual(before)
    expect(await storage()).toEqual(initial)
  } finally {
    await close()
  }
})

test('流式回执同时核对分段工具与续问，断流、撤权和迟到不执行复算', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('tool-stream'))
  try {
    await resize(app, page, 1440, 980)
    await openPilot(page, '云端通道')
    const before = await status(page)
    await radio(page, '流式回执').click()
    await radio(page, '正文回执').press('ArrowRight')
    await expect(radio(page, '分段工具调用')).toBeFocused()
    const section = panel(page).getByRole('region', { name: '分段工具调用依据' })
    const menu = section.getByRole('combobox', { name: /工具情景/ })
    await expect(menu.locator('option')).toHaveCount(12)
    await expect(section).toContainText('已核对用量待核')
    for (const p of ['OpenAI', 'DeepSeek', '通义千问']) {
      await radio(page, p).click()
      await menu.selectOption('late')
      await expect(section).toContainText('只补记用量')
      await expect(section).toContainText('只读工具0 次')
      await menu.selectOption('revoked')
      await expect(section).toContainText('已收回权限')
      await expect(section).toContainText('只读工具0 次')
      await menu.selectOption('answerLost')
      await expect(section).toContainText('200 tokens，另有待核')
      await menu.selectOption('duplicate')
      await expect(section).toContainText('重复回执2 次')
      await expect(section).toContainText('470 tokens')
      await expect(section).toContainText('研究未达标')
    }
    await radio(page, '分段工具调用').evaluate(el => el.scrollIntoView({ block: 'start' }))
    await visiblePilotControls(page)
    await screen(page, 'tool-stream-desk')
    await resize(app, page, 440, 740)
    await menu.selectOption('disagree')
    await expect(section).toContainText('拒绝结论')
    await expect(section).toContainText('4.21%')
    expect(await section.evaluate(root => root.scrollWidth - root.clientWidth)).toBeLessThanOrEqual(1)
    await section.evaluate(root => root.scrollIntoView({ block: 'start' }))
    await visiblePilotControls(page)
    await screen(page, 'tool-stream-small')
    await radio(page, '正文回执').click()
    await expect(radio(page, '通义千问')).toHaveAttribute('aria-checked', 'true')
    await expect(panel(page).getByRole('region', { name: '逐段回执依据' })).toBeVisible()
    expect(await status(page)).toEqual(before)
  } finally {
    await close()
  }
})

test('消息预览的日报与周报保持两路隔离，更正、跨日、撤权和恢复不改动通知', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('digest'))
  try {
    await resize(app, page, 1440, 980)
    await openPilot(page, '通知演练')
    const before = await status(page)
    const open = action(page, '日报与周报')
    await open.press('Enter')
    const region = panel(page).getByRole('region', { name: '日报与周报预览' })
    const facts = region.locator('.digest-facts')
    const text = region.locator('.digest-body')
    const mode = region.getByRole('combobox', { name: '交接检查' })
    const proof = region.getByRole('combobox', { name: '模拟身份检查' })
    const late = region.locator('.digest-late')
    await expect(facts).toContainText('提醒6')
    await expect(facts).toContainText('交接7')
    await expect(facts).toContainText('更正已送达2')
    await expect(text).not.toContainText(/M9|M10|@|http|元|股/)
    await expect(late).toContainText('当日日报　仅受理')
    await expect(late).toContainText('本期周报　送达已证实')
    await radio(page, '零点整').press('ArrowLeft')
    await expect(late).toContainText('当日日报　送达已证实')
    await radio(page, '零点后一秒').click()
    await expect(late).toContainText('当日日报　仅受理')
    await radio(page, '手机简讯').click()
    await expect(text).toHaveText('报告已生成，请在本机核对。仅供复盘。')
    await expect(facts).toContainText('结果未知3')
    await radio(page, '完整事件表').press('Enter')
    await expect(text).toHaveCount(0)
    await proof.selectOption('revoked')
    await expect(text).toHaveCount(0)
    await proof.selectOption('confirmed')
    await expect(text).toContainText('更正 M9.2')
    await expect(text).toContainText('更正 M10.2')
    await screen(page, 'digest-desk')
    await radio(page, '1 月 14 日').click()
    await expect(proof).toHaveValue('absent')
    await expect(text).toHaveCount(0)
    await proof.selectOption('confirmed')
    await expect(text).toContainText('M9.1')
    await expect(text).not.toContainText('M10.1')
    for (const v of ['revoked', 'late', 'expired', 'restored']) {
      await mode.selectOption(v)
      await expect(text).toHaveCount(0)
      await expect(proof).toBeDisabled()
    }
    await resize(app, page, 440, 740)
    await mode.selectOption('current')
    await expect(proof).toHaveValue('absent')
    await radio(page, '邮件摘要').click()
    await late.evaluate(el => el.scrollIntoView({ block: 'end' }))
    await contained(page)
    await screen(page, 'digest-small')
    await action(page, '返回通知演练').press('Enter')
    await expect(open).toBeFocused()
    await expect(region).toHaveCount(0)
    expect(await status(page)).toEqual(before)
  } finally {
    await close()
  }
})

test('流式回执重启核账逐一检查双凭证与只核账不重发', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('p2-reconcile'))
  try {
    await resize(app, page, 1440, 1010)
    await openPilot(page, '云端通道')
    const before = await status(page)
    await radio(page, '流式回执').click()
    await radio(page, '分段工具调用').press('ArrowRight')
    await expect(radio(page, '重启核账')).toBeFocused()
    const box = panel(page).getByRole('region', { name: '重启后的回答与用量' })
    const menu = box.getByRole('combobox', { name: '强制退出前的进度' })
    const result = box.getByRole('status')
    const row = (name: string) =>
      result.getByRole('row').filter({ has: page.getByRole('rowheader', { name, exact: true }) })
    await expect(menu.locator('option')).toHaveCount(5)
    await expect(result).toContainText('只补账，不续做')
    for (const p of ['OpenAI', 'DeepSeek', '通义千问']) {
      await radio(page, p).click()
      await radio(page, '工具申请').click()
      await menu.selectOption('stream')
      await expect(row('待核上限')).toContainText('2 格0 格')
      await expect(row('完成复算')).toContainText('0 次0 次')
      await radio(page, '结论续问').click()
      await menu.selectOption('meter')
      await expect(row('回答 token')).toContainText('200 + 待核470')
      await expect(row('周内已核')).toContainText('3 格3 格')
      await expect(result).toContainText('没有采纳结论')
      await menu.selectOption('both')
      await expect(result).toContainText('可核对结论')
      await expect(row('采纳结论')).toContainText('0 次1 次')
      await menu.selectOption('done')
      await expect(result).toContainText('保留已核对的结论')
    }
    await radio(page, '工具申请').click()
    await menu.selectOption('both')
    await expect(row('短期已核')).toContainText('0 格2 格')
    await radio(page, '重启核账').evaluate(el => el.scrollIntoView({ block: 'start' }))
    await visiblePilotControls(page)
    await screen(page, 'reconcile-desk')
    await resize(app, page, 440, 780)
    await radio(page, '结论续问').click()
    await menu.selectOption('meter')
    await result.evaluate(el => el.scrollIntoView({ block: 'start' }))
    await visiblePilotControls(page)
    await screen(page, 'reconcile-compact')
    await box.locator('summary').press('Enter')
    await expect(box.getByRole('table', { name: '连续运行的四种顺序' }).getByRole('row')).toHaveCount(5)
    await expect(box).toContainText('只提交 1 次复算和 1 次结论')
    expect(await box.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await radio(page, '正文回执').click()
    await expect(radio(page, '通义千问')).toHaveAttribute('aria-checked', 'true')
    expect(await status(page)).toEqual(before)
  } finally {
    await close()
  }
})

test('消息预览的关窗与重连复核只读，手机、邮件和迟到更正分别保留', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('notice-worker'))
  try {
    await resize(app, page, 1440, 980)
    await openPilot(page, '通知演练')
    const before = await status(page)
    const open = action(page, '关窗与重连')
    await open.press('Enter')
    const region = panel(page).getByRole('region', { name: '关窗与重连预览' })
    const results = region.getByRole('status')
    const option = (name: string, value: string) =>
      region.getByRole('combobox', { name, exact: true }).selectOption(value)
    await expect(results).toContainText('本次可交接 1 路')
    await screen(page, 'background-desk')
    await option('网络状态', 'pending')
    await expect(results).toContainText('本次可交接 0 路')
    await option('网络状态', 'resynced')
    await option('窗口状态', 'open')
    await expect(results).toContainText('本次可交接 2 路')
    await action(page, '断网补齐').click()
    await option('计划日期', 'M10')
    await expect(results).toContainText('只交接 M10.2')
    await option('恢复同步', '1560')
    await expect(results).toContainText('没有可交接版本')
    await action(page, '报告').click()
    await expect(results).toContainText('可交接')
    await option('完整邮件身份核验', 'no')
    await expect(results).toContainText('分别核验身份')
    await action(page, '重启').click()
    await expect(results).toContainText('不新增交接')
    await option('退出时点', '2')
    await expect(results).toContainText('允许首次交接')
    await resize(app, page, 440, 780)
    await action(page, '更正').click()
    await option('核对时刻', '61')
    await expect(results).toContainText('09:56:01 才获知')
    await results.evaluate(el => el.scrollIntoView({ block: 'end' }))
    await contained(page)
    await screen(page, 'background-compact')
    await action(page, '返回通知演练').press('Enter')
    await expect(open).toBeFocused()
    await expect(region).toHaveCount(0)
    await open.click()
    await expect(results).toContainText('本次可交接 1 路')
    await expect(results).toContainText('M9.1')
    expect(await status(page)).toEqual(before)
  } finally {
    await close()
  }
})

test('跨年四表复核只读，真实格式文件仅用于本机历史重放', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('year-review'))
  try {
    await resize(app, page, 1440, 1000)
    await openPilot(page)
    const before = await status(page)
    const entry = action(page, '跨年四表复核')
    await entry.press('Enter')
    const sheet = page.getByRole('dialog', { name: '跨年四表复核' })
    const run = (name: string) => sheet.getByRole('button', { name, exact: true })
    const fit = async () =>
      expect(
        await sheet.locator('.sheet-body').evaluate(el => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1)
    await expect(sheet.locator('.qr-yr-lead b')).toHaveText(['−14.76', '+18.05'])
    await expect(sheet.locator('.qr-yr-files')).toBeHidden()
    await expect(sheet).toContainText('74 / 80 组可比')
    await fit()
    await screen(page, 'year-desk')
    await run('第 1 季度，13 组可比').click()
    await sheet.getByRole('combobox', { name: '筛选' }).selectOption('1')
    await expect(sheet.locator('.qr-yr-focus')).toContainText('入场日缺行')
    await resize(app, page, 440, 780)
    await run('下一组').press('Enter')
    const focus = sheet.getByRole('region', { name: '当组核对' })
    await expect(focus).toContainText('退出日停牌')
    await focus.scrollIntoViewIfNeeded()
    await fit()
    await screen(page, 'year-compact')
    await run('使用本机四表').click()
    await expect(sheet.locator('.qr-yr-results')).toHaveCount(0)
    const read = sheet.locator('input[type=file]')
    const header = 'date,code,open,high,low,close,preclose,volume,adjustflag,tradestatus'
    for (const [i, code] of ['sh.600667', 'sz.000001', 'sh.601001', 'sz.300001'].entries()) {
      const lines = ['05', '06', '07'].map(d =>
        ['2026-01-' + d, code, 10, 11, 9, 10, 10, 10000, 3, 1].join(','),
      )
      await read.nth(i).setInputFiles({
        name: 'private.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from([header, ...lines].join('\n')),
      })
    }
    await run('核对四份文件').press('Enter')
    await expect(sheet).toContainText('本人四表 · 事后重放')
    await expect(sheet).toContainText('1 / 80 组可比')
    await expect(sheet.locator('.qr-yr-results .qr-yr-pill')).toHaveText(['样本不足', '样本不足'])
    await expect(sheet).not.toContainText('private.csv')
    await fit()
    await page.keyboard.press('Escape')
    await expect(entry).toBeFocused()
    await entry.press('Enter')
    await expect(sheet).toContainText('内置虚构四表')
    await expect(sheet).not.toContainText('000001.SZ')
    await run('清除四表').press('Enter')
    await expect(sheet.locator('.qr-yr-summary')).toHaveCount(0)
    await page.keyboard.press('Escape')
    expect(await status(page)).toEqual(before)
  } finally {
    await close()
  }
})

test('多次尝试核账保留跨月回执，清空本人记录且不改变通道', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('usage-attempts'))
  try {
    await resize(app, page, 1440, 940)
    await openPilot(page, '云端通道')
    const before = await status(page)
    await radio(page, '用量月报').click()
    await radio(page, '单次月报').press('ArrowRight')
    const report = panel(page).getByRole('region', { name: '多次尝试核账' })
    await expect(report).toContainText('8 项任务 · 11 次尝试')
    await expect(report).toContainText('2 笔未决')
    await expect(report).toContainText('已结算¥2.92')
    await expect(report).toContainText('仍占用¥1.00')
    await report.evaluate(el => el.scrollIntoView({ block: 'center' }))
    await screen(page, 'attempt-cloud')
    await radio(page, '补齐回执').click()
    await expect(report).toContainText('¥3.67 已核清')
    await expect(report).toContainText('2026-12¥2.85 已结')
    await expect(report).toContainText('2027-01¥0.82 已结')
    await report.locator('summary').press('Enter')
    await expect(report.locator('li')).toHaveCount(8)
    await expect(report.locator('li').nth(2)).toContainText('T003 · 失败')
    await expect(report.locator('li').nth(2)).toContainText('¥1.20 已结')
    await radio(page, '本人表格').click()
    const input = report.locator('input[type=file]')
    const source = 'task,channel,outcome,attempts,ordinal,request,month,state,reservedFen,actualFen\n'
    const attempt = 'T555,qwen-metered,done,1,1,R444,2026-12,settled,100,94'
    const pick = (csv: string) =>
      input.setInputFiles({
        name: 'private-do-not-display.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(csv),
      })
    await pick(source + attempt + '\n' + attempt)
    await expect(report).toContainText('忽略 1 条重复行')
    await expect(report).toContainText('¥0.94 已核清')
    expect(await input.inputValue()).toBe('')
    await pick(source + attempt + '\n' + attempt.replace('94', '95'))
    await expect(report.getByRole('status')).toContainText('每轮尝试须有唯一序号')
    await expect(report).not.toContainText('¥0.94')
    await expect(report).not.toContainText('private-do-not-display')
    await pick(source + attempt)
    await expect(report).toContainText('¥0.94 已核清')
    await action(page, '清除费用表').press('Enter')
    await expect(report).toContainText('等待选择文件')
    await expect(report).not.toContainText('¥0.94')
    await resize(app, page, 426, 720)
    await report.locator('summary').press('Enter')
    await contained(page)
    await pick(source + attempt)
    await expect(report).toContainText('¥0.94 已核清')
    await contained(page)
    await radio(page, '回执未齐').click()
    await radio(page, '本人表格').click()
    await expect(report).toContainText('等待选择文件')
    await expect(report).not.toContainText('¥0.94')
    await radio(page, '补齐回执').click()
    await report.locator('.cloud-attempt-count').evaluate(el => el.scrollIntoView({ block: 'start' }))
    await screen(page, 'attempt-compact')
    await radio(page, '通道测试').click()
    expect(await status(page)).toEqual(before)
  } finally {
    await close()
  }
})

test('自研工具在安装环境逐项核对本机限制，不保留试算许可', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('impact-limit-check'))
  try {
    await resize(app, page, 1440, 940)
    await home(page).click()
    const before = await status(page)
    const entry = panel(page).getByRole('button', { name: /自研工具/ })
    await entry.click()
    const sheet = page.getByRole('dialog', { name: '自研工具 · 成交冲击估算' })
    const select = (name: string) => sheet.getByRole('radio', { name })
    await select('运行限制').click()
    const result = sheet.getByRole('status')
    const submit = sheet.getByRole('button', { name: '核对本机运行限制' })
    await expect(result).toHaveText('尚未运行')
    await submit.press('Enter')
    await expect(result).toContainText('五项符合预期 · 临时许可已撤回', { timeout: 55000 })
    const evidence = sheet.locator('dl dd')
    await expect(evidence).toHaveText([
      '复算一致均值 0.77%',
      '复算一致均值 0.79%',
      '申请被拒',
      '超时终止',
      '越界终止',
    ])
    const fit = async () =>
      expect(
        await sheet.locator('.sheet-body').evaluate(el => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1)
    await fit()
    await screen(page, 'impact-limits-desk')
    await resize(app, page, 426, 680)
    await fit()
    await evidence.last().scrollIntoViewIfNeeded()
    await expect(evidence.last()).toBeInViewport()
    await screen(page, 'impact-limits-compact')
    await select('代码与测试').click()
    await select('运行限制').click()
    await expect(result).toHaveText('尚未运行')
    await expect(evidence).toHaveText(['—', '—', '—', '—', '—'])
    await page.keyboard.press('Escape')
    await expect(entry).toBeFocused()
    expect(await status(page)).toEqual(before)
  } finally {
    await close()
  }
})
