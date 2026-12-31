import { writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { expect, test, type Page } from '@playwright/test'
import { launch, resize, screen } from './fixture'
import { intercept, requests } from './quote-fixture'

const head =
  'exchange,code,trade_date,open,high,low,close,pre_close,volume_shares,amount_yuan,adjustment\n'
const first = 'SZ,000001,20251229,11,13,10,12,11,360,4200,raw\n'
const second = 'SH,600000,20251230,12,14,11,13,12,172,2150,raw\n'
const revised = first.replace('10,12,', '10,13,')
async function choose(page: Page, text: string) {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: /^(选择文件|重新选择)$/ }).click(),
  ])
  await chooser.setFiles({ name: 'example.csv', mimeType: 'text/csv', buffer: Buffer.from(text) })
}
const open = async (page: Page) => {
  await page.getByRole('button', { name: '导入本机日线' }).click()
  await expect(page.getByRole('button', { name: '选择文件' })).toBeEnabled()
}

test('personal history is previewed before saving, preserves revisions and survives restart', async ({}, info) => {
  const parent = info.outputPath('daily')
  const session = await launch(parent)
  const { page } = session
  try {
    await open(page)
    const save = page.getByRole('button', { name: '确认保存到本机' })
    await choose(page, 'PRIVATE_CELL')
    await expect(page.locator('.local-panel [role=alert]')).toBeVisible()
    await expect(page.locator('.local-panel')).not.toContainText('PRIVATE_CELL')
    await choose(page, head.replace(',adjustment', '') + first.replace(',raw', ''))
    await expect(page.locator('.local-preview')).toContainText('只能预览')
    await expect(save).toHaveCount(0)
    await choose(page, head + first + second + first)
    await expect(page.locator('.local-preview')).toContainText('重复 1')
    expect(await page.evaluate(() => window.guanchao.dailyEditions())).toEqual([])
    await save.click()
    await expect(page.locator('.day-chart')).toContainText('000001.SZ')
    await page.getByLabel('选择历史证券').selectOption('600000.SH')
    await expect(page.locator('.day-chart')).toContainText('600000.SH')
    await page.getByLabel('本版本代码或简称').fill('000001')
    await page.getByLabel('本版本代码或简称').press('Enter')
    await expect(page.locator('.daily-title')).toContainText('12.00')
    await choose(page, head + second + revised)
    await expect(page.locator('.local-preview')).toContainText('收盘 12.00 → 13.00')
    await screen(page, 'p14-correction')
    await save.click()
    // The preview contains the same correction while the write is still pending.
    await expect(page.getByRole('status').filter({ hasText: '已保存版本 #2' })).toBeVisible()
    await expect(page.getByLabel('日线版本', { exact: true })).toHaveValue('2')
    const correction = page.locator('.day-chart .day-revised')
    await expect(correction).toContainText('收盘 12.00 → 13.00')
    await choose(page, head + second + first)
    await expect(page.locator('.local-preview')).toContainText('版本 #1 已收录')
    await expect(save).toHaveCount(0)
    await page.getByRole('button', { name: '关闭预览' }).click()
    await expect(correction).toContainText('本版更正')
    await page.getByLabel('日线版本', { exact: true }).selectOption('1')
    await expect(page.getByLabel('选择历史证券')).toBeEnabled()
    await page.getByLabel('选择历史证券').selectOption('000001.SZ')
    await expect(page.locator('.daily-title')).toContainText('12.00')
    await expect(correction).toHaveCount(0)
    const demo = await page.evaluate(() => window.guanchao.snapshot('10:33:01'))
    expect(demo.quotes.every(q => q.symbol.startsWith('DEMO'))).toBe(true)
  } finally {
    await session.close()
  }
  const again = await launch(parent)
  try {
    await open(again.page)
    await expect(again.page.locator('.day-chart .day-revised')).toContainText('收盘 12.00 → 13.00')
    expect((await again.page.evaluate(() => window.guanchao.dailyEditions())).map(e => e.id)).toEqual([
      2, 1,
    ])
    await resize(again.app, again.page, 426, 750)
    await expect(again.page.getByRole('dialog')).toBeVisible()
    await screen(again.page, 'p14-file-narrow')
    const sizes = await again.page.locator('.sheet-body').evaluate(e => [e.clientWidth, e.scrollWidth])
    expect(sizes[0]).toBe(sizes[1])
  } finally {
    await again.close()
  }
})

test('three explicit synthetic probes use only the selected local model, with no silent retry', async ({}, info) => {
  const calls: string[] = []
  const messages: string[] = []
  const service = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    calls.push(req.url!)
    res.setHeader('Content-Type', 'application/json')
    if (req.url === '/v1/models') {
      res.end(
        JSON.stringify({
          object: 'list',
          data: [
            {
              object: 'model',
              id: 'stock-local',
              owned_by: 'llamacpp',
              meta: { n_params: 1000000, size: 123000 },
            },
          ],
        }),
      )
      return
    }
    if (req.url === '/v1/chat/completions') {
      const body = Buffer.concat(chunks).toString()
      messages.push(body)
      const locate = messages.length > 3
      const aliases = messages.length > 5
      const later = aliases
        ? messages.length === 7
        : locate
          ? messages.length === 5
          : messages.length !== 1
      const content = JSON.stringify({
        source: later ? 'B' : 'A',
        ...(aliases
          ? { row: messages.length === 8 ? 'R2' : later ? 'R1' : 'R3' }
          : locate
            ? { row: later ? 'R4' : 'R2' }
            : { value: later ? 105600 : 123400 }),
        unit: '分',
      })
      res.end(
        JSON.stringify({
          object: 'chat.completion',
          id: 'reply-' + messages.length,
          model: 'stock-local',
          choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
          usage: { prompt_tokens: 79, completion_tokens: 21, total_tokens: 100 },
        }),
      )
      return
    }
    res.writeHead(404).end()
  })
  service.listen(0, '127.0.0.1')
  await once(service, 'listening')
  try {
    const address = service.address()
    if (!address || typeof address === 'string') throw new Error('missing fixture address')
    const session = await launch(info.outputPath('probe'))
    const { page } = session
    try {
      await intercept(session.app)
      await page.getByRole('button', { name: /查看真实行情/ }).click()
      await page.getByLabel('沪深股票代码').fill('600666')
      await page.getByRole('button', { name: '查询行情' }).click()
      await expect(page.getByTestId('online-price')).toHaveText('26.25')
      await page.keyboard.press('Escape')
      await open(page)
      await choose(page, head + first)
      await expect(page.locator('.local-preview')).toBeVisible()
      await page.getByRole('radio', { name: '模型核验', exact: true }).click()
      await page.getByLabel('本机端口').fill(String(address.port))
      expect(calls).toEqual([])
      await page.getByRole('button', { name: '核验两版财报' }).click()
      await expect(page.locator('.probe-result')).toContainText('两版金额核对一致')
      await expect(page.locator('.probe-result')).toContainText('1,056.00 元')
      expect(calls).toEqual(['/v1/models', '/v1/chat/completions', '/v1/models', '/v1/chat/completions'])
      expect(messages[0]).toContain('123400')
      expect(messages[0]).not.toContain('105600')
      expect(messages[1]).toContain('105600')
      expect(messages.join('')).not.toMatch(/000001|20251229|raw|example\.csv|guanchao/i)
      await page.getByRole('button', { name: '核验两版财报' }).click()
      await expect(page.locator('.local-panel [role=alert]')).toContainText('未通过')
      await expect(page.locator('.probe-result')).toHaveCount(0)
      expect(calls).toHaveLength(6)
      await page.getByRole('radio', { name: '定位原文', exact: true }).click()
      expect(calls).toHaveLength(6)
      await page.getByRole('button', { name: '核验两版财报' }).click()
      await expect(page.locator('.probe-result')).toContainText('两版原文定位正确')
      await expect(page.locator('.probe-result')).toContainText('更正披露 · R4')
      await expect(page.locator('.probe-result')).toContainText('1,056.00 元')
      expect(calls).toHaveLength(10)
      expect(messages.slice(3).join('')).not.toMatch(
        /000001|20251229|123400|105600|123,400|105,600|853100|98500|92700|example\.csv|guanchao/i,
      )
      await screen(page, 'p14-probe-citation')
      await page.getByRole('radio', { name: '全称辨认', exact: true }).click()
      expect(calls).toHaveLength(10)
      await expect(page.locator('.probe-result')).toHaveCount(0)
      await page.getByRole('button', { name: '核验两版财报' }).click()
      await expect(page.locator('.probe-result')).toContainText('两版全称辨认正确')
      await expect(page.locator('.probe-result')).toContainText('初次披露 · R3')
      await expect(page.locator('.probe-result')).toContainText('更正披露 · R1')
      await expect(page.locator('.probe-field')).toHaveText([
        '本期归属于母公司股东的净利润',
        '本期归属于母公司股东的净利润',
      ])
      expect(calls).toHaveLength(14)
      expect(messages.slice(5).join('')).not.toMatch(
        /000001|20251229|123400|105600|141500|18100|17800|92700|example\.csv|guanchao/i,
      )
      expect(messages[5]).toContain('本题的')
      await screen(page, 'p16-alias')
      await page.getByRole('button', { name: '核验两版财报' }).click()
      await expect(page.locator('.local-panel [role=alert]')).toContainText(
        '没有选中本期归母净利润的原文行，整组不采用',
      )
      await expect(page.locator('.probe-result')).toHaveCount(0)
      expect(calls).toHaveLength(16)
      expect(messages.join('')).not.toMatch(/600666|26\.25|31605000|2026-03-27|ashareapi/i)
      expect(await requests(session.app)).toEqual(['https://api.ashareapi.com/v1/quote?code=sh600666'])
      expect(await page.evaluate(() => window.guanchao.dailyEditions())).toEqual([])
    } finally {
      await session.close()
    }
  } finally {
    service.closeAllConnections()
    service.close()
  }
})

// Synthetic weekdays in three intervals free of market holidays. A non-trading
// cutoff and missing symbols must not be silently replaced by later records.
function candles() {
  const lines = [head, first]
  let prev = 1200
  for (const [a, b] of [
    ['2025-02-10', '2025-03-28'],
    ['2025-05-06', '2025-05-30'],
    ['2025-06-04', '2025-09-26'],
  ] as const) {
    for (let ms = Date.parse(a); ms <= Date.parse(b); ms += 86400000) {
      const date = new Date(ms)
      if ([0, 6].includes(date.getUTCDay())) continue
      const day = date.toISOString().slice(0, 10).replaceAll('-', '')
      const i = lines.length
      const close = Math.round(1210 + Math.sin(i / 6) * 53 + Math.sin(i / 2.5) * 33 + i)
      const high = Math.max(prev, close) + 5 + (i % 11)
      const low = Math.min(prev, close) - 3 - (i % 13)
      const shares = 100 * (23 + ((i * 7) % 43))
      lines.push(
        [
          'SH',
          '600000',
          day,
          prev / 100,
          high / 100,
          low / 100,
          close / 100,
          prev / 100,
          shares,
          (shares * close) / 100,
          'raw',
        ].join(',') + '\n',
      )
      prev = close
    }
  }
  return lines.join('')
}

test('local code shortcuts, date cutoff and chart navigation stay on the selected data', async ({}, info) => {
  const { page, close } = await launch(info.outputPath('dates'))
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const title = page.locator('.daily-title')
  const legend = page.locator('.day-legend span').first()
  const shortcut = async (code: string) => {
    await page.keyboard.press('Control+k')
    const field = page.getByRole('combobox')
    await field.fill(code)
    await page.getByText('在本机历史日线查找 ' + code.toUpperCase(), { exact: true }).click()
  }
  try {
    await open(page)
    await choose(page, candles())
    await button('确认保存到本机').click()
    await expect(title).toContainText('000001.SZ')
    await page.keyboard.press('Escape')
    await shortcut('600000.sh')
    await expect(title).toContainText('2025-09-26')
    await expect(title).toContainText('600000.SH')
    await expect(legend).toContainText('80 根')
    const date = page.getByLabel('日线截止日期')
    await date.fill('2025-02-09')
    await button('定位').click()
    await expect(page.getByText(/所选日期及以前没有日线/)).toBeVisible()
    await expect(title).toHaveCount(0)
    await date.fill('2025-09-07')
    await button('定位').click()
    await expect(title).toContainText('2025-09-05')
    await expect(page.getByText(/当天没有记录/)).toBeVisible()
    await button('回到最新').click()
    await expect(title).toContainText('2025-09-26')
    await button('展开图表').click()
    await expect(button('收起图表')).toHaveAttribute('aria-pressed', 'true')
    const slider = page.getByRole('slider', { name: '查看本页交易日' })
    await slider.scrollIntoViewIfNeeded()
    const area = (await slider.boundingBox())!
    const x = area.x + area.width * 0.274,
      y = area.y + area.height / 2
    const initial = await legend.innerText()
    await page.mouse.click(x, y)
    await expect(legend).toHaveText(initial)
    const selected = await slider.getAttribute('aria-valuetext')
    await page.mouse.wheel(0, -94)
    await expect(legend).toContainText('64 根')
    await expect(slider).toHaveAttribute('aria-valuetext', selected!)
    const zoomed = await legend.innerText()
    await page.mouse.down()
    await page.mouse.move(x + area.width * 0.1, y, { steps: 5 })
    await page.mouse.up()
    await expect(legend).not.toHaveText(zoomed)
    await slider.press('Home')
    await expect(title).toContainText('2025-02-10')
    await slider.press('ArrowRight')
    await expect(title).toContainText('2025-02-11')
    await slider.press('End')
    await expect(title).toContainText('2025-09-26')
    await screen(page, 'p14-local-chart')
    await button('收起图表').click()
    await page.keyboard.press('Escape')
    await shortcut('600009')
    await expect(page.getByText(/没有匹配的证券/)).toBeVisible()
    await expect(title).toHaveCount(0)
  } finally {
    await close()
  }
})

test('cross-source comparison matches code and day, never fills holes and keeps both versions intact', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('reconcile'))
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const report = page.locator('.source-compare')
  const totals = report.locator('.compare-totals')
  const title = page.locator('.daily-title')
  try {
    await open(page)
    const line = (d: string, prev = '11') =>
      'SZ,000001,' + d + ',11,13,10,12,' + prev + ',360,4200,raw\n'
    await choose(
      page,
      head + line('20251225') + line('20251226') + line('20251229', '') + line('20251230'),
    )
    await button('确认保存到本机').click()
    await expect(title).toContainText('2025-12-30')
    await choose(
      page,
      'ts_code,trade_date,open,high,low,close,vol,amount,pre_close\n' +
        '000001.SZ,20251225,11,13,10,12,3.6,4.2,11\n000001.SZ,20251229,11,13,10,12,3.6,4.2,11\n000001.SZ,20251230,11,13,10,12.01,3.6,4.2,11\n',
    )
    await button('确认保存到本机').click()
    await expect(title).toContainText('12.01')
    await page.getByLabel('日线版本', { exact: true }).selectOption('1')
    await expect(title).toContainText('12.00')
    await report.locator('summary').click()
    await expect(totals).toHaveCount(0)
    await button('核对本页').click()
    for (const kind of ['完全一致', '无当日记录', '有缺项', '数值不同'])
      await expect(totals).toContainText(kind + ' 1 日')
    const closeRow = report.getByRole('row').filter({ hasText: '收盘' })
    await expect(closeRow.getByRole('cell')).toHaveText(['12.00', '12.01', '不同'])
    await report.locator('table').scrollIntoViewIfNeeded()
    await screen(page, 'p14-reconcile')
    await button('定位下一处待核').click()
    await expect(title).toContainText('2025-12-26')
    await expect(report).toContainText('未用其他日期或证券补齐')
    await expect(report.locator('table')).toHaveCount(0)
    await button('定位下一处待核').click()
    await expect(report.locator('caption')).toContainText('2025-12-29')
    await expect(report.getByRole('row').filter({ hasText: '前收' }).getByRole('cell')).toHaveText([
      '—',
      '11.00',
      '缺项',
    ])
    await resize(app, page, 426, 720)
    const sizes = await page.locator('.sheet-body').evaluate(e => [e.scrollWidth, e.clientWidth])
    expect(sizes[0]).toBe(sizes[1])
    await page.getByLabel('日线版本', { exact: true }).selectOption('2')
    await expect(title).toContainText('12.01')
    await expect(totals).toHaveCount(0)
    expect((await page.evaluate(() => window.guanchao.dailyEditions())).length).toBe(2)
  } finally {
    await close()
  }
})

test('personal history can be reopened from the sidebar and by provider or format', async ({}, info) => {
  const { page, close } = await launch(info.outputPath('entry'))
  const local = page.getByRole('button', { name: '本机历史日线与模型核验' })
  try {
    await local.click()
    await expect(page.getByRole('button', { name: '选择文件' })).toBeEnabled()
    await page.keyboard.press('Escape')
    await expect(local).toBeFocused()
    await page.keyboard.press('Control+k')
    const field = page.getByRole('combobox')
    const entry = page.getByText('本机日线导入与模型核验', { exact: true })
    for (const alias of ['历史日线', 'CSV', 'tushare', 'BaoStock', 'llama.cpp', 'ollama', '本机接入']) {
      await field.fill(alias)
      await expect(entry).toBeVisible()
    }
    await entry.click()
    await expect(page.getByRole('button', { name: '选择文件' })).toBeEnabled()
    await expect(page.locator('.local-preview')).toHaveCount(0)
    expect(await page.evaluate(() => window.guanchao.dailyEditions())).toEqual([])
  } finally {
    await close()
  }
})

test('whole-file check sees both sides without saving, stays usable on a narrow display and drops stale results', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('pair'))
  const action = (name: string) => page.getByRole('button', { name, exact: true })
  const select = (side: string, text: string) =>
    page.getByLabel('选择日线文件 ' + side, { exact: true }).setInputFiles({
      name: 'PRIVATE-' + side + '.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(text),
    })
  const run = action('核对两份文件')
  const results = page.getByRole('region', { name: '整表核对结果' })
  try {
    await expect(page.getByRole('button', { name: '导入本机日线' })).toBeVisible()
    await page.keyboard.press('Control+,')
    await page.getByRole('radio', { name: '深色' }).click()
    await page.getByRole('radio', { name: '130%' }).click()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+k')
    await page.getByRole('combobox').fill('整表核对')
    await page.getByText('本机日线导入与模型核验', { exact: true }).click()
    await expect(page.getByRole('radio', { name: '整表核对' })).toBeChecked()
    await expect(run).toBeDisabled()
    const row = first.replace('20251229', '20251230')
    const raw =
      head +
      first +
      row +
      first.replace('20251229', '20251225').replace('12,11,360', '12,,360') +
      first.replace('20251229', '20251226')
    const peer =
      head +
      first +
      row.replace('10,12,11', '10,12.01,11') +
      second +
      first.replace('20251229', '20251225')
    for (const invalid of ['', 'a'.repeat(4194305)]) {
      await select('A', invalid)
      await expect(page.locator('.check-files [role=alert]')).toContainText('文件 A')
      await expect(run).toBeDisabled()
    }
    await select('A', raw)
    // Chromium also raises cancel when choosing the same file a second time.
    await page.getByLabel('选择日线文件 B').dispatchEvent('cancel', { bubbles: true })
    await expect(action('重选文件 A')).toBeVisible()
    await expect(run).toBeDisabled()
    await select('B', peer)
    await run.focus()
    await page.keyboard.press('Enter')
    await expect(results).toContainText('4 条待核')
    await screen(page, 'p15-files')
    await expect(results).toContainText('共 5 个证券与日期组合')
    await expect(results).toContainText('双方均有成交 3 条')
    await expect(results).toContainText('七项一致 1 条')
    await expect(results).toContainText('12.01 元')
    await expect(results).toContainText('12.00 元')
    await expect(page.locator('.local-panel')).not.toContainText('PRIVATE')
    await action('仅 B 有记录 1').click()
    await expect(results).toContainText('600000.SH')
    await expect(results).toContainText('A 无当日记录')
    await action('仅 A 有记录 1').click()
    await expect(results).toContainText('2025-12-26')
    await action('有缺项 1').click()
    await expect(results).toContainText('前收')
    await expect(results).toContainText('A 缺项')
    await page.getByText(/逐项统计 · 只计/).click()
    await expect(page.getByRole('region', { name: '七个字段统计' }).locator('tbody tr')).toHaveCount(7)
    await resize(app, page, 426, 750)
    await action('数值不同 1').focus()
    await page.keyboard.press('Enter')
    await expect(action('数值不同 1')).toHaveAttribute('aria-pressed', 'true')
    await screen(page, 'p15-files-small')
    await expect
      .poll(() =>
        page
          .locator('.check-files,.local-nav,.local-panel')
          .evaluateAll(nodes => nodes.filter(n => n.scrollWidth > n.clientWidth + 1).length),
      )
      .toBe(0)
    await select('B', 'PRIVATE_MARKER')
    await expect(results).toHaveCount(0)
    await run.click()
    await expect(page.locator('.check-files [role=alert]')).toContainText('文件 B')
    await expect(page.locator('.check-files')).not.toContainText('PRIVATE')
    await select('B', raw)
    await run.click()
    await expect(results).toContainText('两份文件字节完全相同')
    // Identical displayed prices do not prove an unadjusted history. Keep
    // these fixtures synthetic and verify the rejection on either input.
    for (const side of ['A', 'B']) {
      await select(side === 'A' ? 'B' : 'A', raw)
      for (const [text, reason] of [
        [raw.replaceAll(',raw', ',split-adjusted'), '复权列只接受'],
        [raw.replace(',adjustment', '').replaceAll(',raw', ''), '请先确认文件为不复权日线'],
      ]) {
        await select(side, text)
        await run.click()
        const error = page.locator('.check-files [role=alert]')
        await expect(error).toContainText('文件 ' + side)
        await expect(error).toContainText(reason)
        await expect(results).toHaveCount(0)
      }
    }
    await action('清空文件').click()
    await expect(results).toHaveCount(0)
    await expect(run).toBeDisabled()
    await select('A', raw)
    await select('B', peer)
    await page.getByRole('radio', { name: '日线文件' }).click()
    await page.getByRole('radio', { name: '整表核对' }).click()
    await expect(run).toBeDisabled()
    expect(await page.evaluate(() => window.guanchao.dailyEditions())).toEqual([])
    await resize(app, page, 1440, 900)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+k')
    await page.getByRole('combobox').fill('llama.cpp')
    await page.getByText('本机日线导入与模型核验', { exact: true }).click()
    await expect(page.getByRole('radio', { name: '模型核验' })).toBeChecked()
    await expect(page.locator('.local-panel')).not.toContainText('PRIVATE')
  } finally {
    await close()
  }
})

test('whole-file details page by code, distinguish no rows from no issues and use the original snapshot', async ({}, info) => {
  const { page, close } = await launch(info.outputPath('find-pair'))
  const check = page.getByRole('region', { name: '整表核对结果' })
  const button = (name: string) => check.getByRole('button', { name, exact: true })
  const code = page.getByRole('textbox', { name: '待核证券代码' })
  const search = async (query: string) => {
    await code.fill(query)
    await code.press('Enter')
    await expect(check).toContainText('代码 ' + query.toUpperCase() + ' ·')
  }
  try {
    await open(page)
    await page.getByRole('radio', { name: '整表核对' }).click()
    const a = Array.from({ length: 41 }, (_, i) => first.replace('000001', String(300000 + i)))
    const chooseFile = (side: string, data: string) =>
      page
        .getByLabel('选择日线文件 ' + side)
        .setInputFiles({ name: side + '.csv', mimeType: 'text/csv', buffer: Buffer.from(data) })
    const path = info.outputPath('source-A.csv')
    await writeFile(path, head + first + a.reverse().join(''))
    await page.getByLabel('选择日线文件 A').setInputFiles(path)
    await chooseFile('B', head + first + second)
    await page.getByRole('button', { name: '核对两份文件' }).click()
    await expect(check).toContainText('42 条待核')
    await expect(check.locator('.file-issues li')).toHaveCount(20)
    await expect(check).toContainText('300000.SZ')
    // The file on disk changes after the first report. Later pages belong to that report.
    await writeFile(path, 'STALE')
    await button('下一页').click()
    await expect(check).toContainText('300020.SZ')
    await button('末页').click()
    await expect(check.locator('.file-issues li')).toHaveCount(1)
    await expect(check).toContainText('300040.SZ')
    await expect(button('下一页')).toBeDisabled()
    await button('上一页').click()
    await expect(check).toContainText('300039.SZ')
    await button('首页').click()
    await expect(check).toContainText('300000.SZ')
    await search('30004')
    await expect(check).toContainText('命中 1 条，待核 1 条')
    await expect(check).toContainText('300040.SZ')
    await expect(check).toContainText('42 条待核')
    await search('000001.sz')
    await expect(check).toContainText('命中 1 条，待核 0 条')
    await search('000001.SH')
    await expect(check).toContainText('两份文件均未找到')
    await search('600000')
    await expect(button('仅 B 有记录 1')).toHaveAttribute('aria-pressed', 'true')
    await button('清除筛选').click()
    await expect(button('仅 A 有记录 41')).toBeEnabled()
    await expect(code).toHaveValue('')
    expect(await page.evaluate(() => window.guanchao.dailyEditions())).toEqual([])
  } finally {
    await close()
  }
})

test('income review separates scopes, missing dates and statement checks without writing a version', async ({}, info) => {
  const { page, app, close } = await launch(info.outputPath('income'))
  const result = page.getByRole('region', { name: '利润表核对结果' })
  const items = result.getByRole('listitem')
  const file = page.getByLabel('选择利润表文件')
  const select = async (data: string) =>
    file.setInputFiles({ name: 'PRIVATE.csv', mimeType: 'text/csv', buffer: Buffer.from(data) })
  try {
    await expect(page.getByRole('button', { name: '导入本机日线' })).toBeVisible()
    await page.keyboard.press('Control+k')
    await page.getByRole('combobox').fill('归母净利润')
    await page.getByText('本机利润表核对', { exact: true }).click()
    await expect(page.getByRole('radio', { name: '利润表' })).toBeChecked()
    const header =
      'ts_code,ann_date,f_ann_date,end_date,report_type,basic_eps,n_income,n_income_attr_p,minority_gain\n'
    const origin = '300001.SZ,20250426,20250426,20241231,1,0.91,1500000.00,1234000,266000\n'
    const revision = '300001.SZ,20250428,20250429,20241231,1,0.81,1322000.01,1056000,266000\n'
    const separate = '300001.SZ,20250426,20250426,20241231,6,0.78,1200000,,\n'
    const missing = '300002.SZ,20250430,,20250331,2,0.12,560000,540000,\n'
    const sample = header + origin + origin + revision + separate + missing
    await select(sample)
    await expect(result).toContainText('有效记录 4 条')
    await expect(result).toContainText('相同记录已合并 1 条')
    await expect(result).toContainText('实际公告日缺失 1 条')
    await expect(result).not.toContainText('PRIVATE')
    await expect(items).toHaveCount(4)
    await expect(result).toContainText('相符 1 条　有差额 1 条　未验算 2 条')
    await expect(items.first()).toContainText('待核差额 0.01')
    await expect(items.first()).toContainText('1,056,000')
    await expect(items.first()).toContainText('同口径多条')
    await screen(page, 'p15-income')
    await result.getByLabel('实际公告日早于').fill('2025-04-29')
    await expect(items).toHaveCount(2)
    await expect(result).not.toContainText('1,056,000')
    await expect(result).not.toContainText('同口径多条')
    await result.getByLabel('报表口径').selectOption('6')
    await expect(items).toHaveCount(1)
    await expect(items).toContainText('不验合并等式')
    await result.getByRole('button', { name: '重置筛选' }).click()
    await result.getByLabel('证券代码').fill('300001.sz')
    await expect(items).toHaveCount(3)
    await result.getByLabel('只看等式有差额').check()
    await expect(items).toHaveCount(1)
    await resize(app, page, 426, 750)
    await expect
      .poll(() =>
        page
          .locator('.local-nav,.income-filters,.income-check,.income-rows')
          .evaluateAll(nodes => nodes.filter(n => n.scrollWidth > n.clientWidth + 1).length),
      )
      .toBe(0)
    await items.first().scrollIntoViewIfNeeded()
    await screen(page, 'p15-income-small')
    await select(header + 'PRIVATE_PERSONAL_DATA')
    await expect(result).toHaveCount(0)
    await expect(page.locator('.income-check [role=alert]')).toContainText('第 2 行')
    await expect(page.locator('.income-check')).not.toContainText('PRIVATE')
    await select(
      header +
        Array.from({ length: 13 }, (_, i) => origin.replace('300001', String(300000 + i))).join(''),
    )
    await expect(items).toHaveCount(10)
    await result.getByRole('button', { name: '下一页' }).click()
    await expect(items).toHaveCount(3)
    await expect(items.last()).toContainText('300012.SZ')
    await page.getByRole('button', { name: '清空结果' }).click()
    await expect(result).toHaveCount(0)
    await select(sample)
    await expect(items).toHaveCount(4)
    await page.getByRole('radio', { name: '模型核验' }).click()
    await page.getByRole('radio', { name: '利润表' }).click()
    await expect(result).toHaveCount(0)
    expect(await page.evaluate(() => window.guanchao.dailyEditions())).toEqual([])
  } finally {
    await close()
  }
})

test('before saving, retain the file reference and flag a change computed from another base', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('reference-preview'))
  const csv = [
    'ts_code,trade_date,open,high,low,close,pre_close,change,pct_chg,vol,amount',
    '300001.SZ,20251229,12,12,12,12,12,0,0,1,1.20',
    '300001.SZ,20251230,12,12.2,12,12.10,11.90,0.10,0.83,1,1.21',
    '300001.SZ,20251231,12,12.3,12,12.20,,0.10,0.83,1,1.22',
  ].join('\n')
  try {
    await open(page)
    await choose(page, csv)
    const preview = page.locator('.local-preview')
    await expect(preview).toContainText('涨跌额与本行收盘、前收不符，首处为数据第 2 条')
    await expect(preview).toContainText('涨跌幅与重算结果不符')
    await expect(preview).toContainText('缺文件前收，无法核对，首处为数据第 3 条')
    const area = preview.getByRole('region', { name: '日线抽样明细' })
    const row = area.locator('tbody').nth(1)
    await expect(row.getByRole('cell')).toHaveText([
      '2025-12-30',
      '12.10',
      '11.90',
      '+1.68%',
      '12.00',
      '12.20',
      '12.00',
      '100',
    ])
    await expect(area.locator('tbody').last()).toContainText('前收缺失')
    await expect(area).not.toContainText('0.83%')
    await screen(page, 'p17-reference')
    const review = preview.locator('.change-review')
    const toggle = review.locator('summary')
    await expect(toggle).toHaveText('对照文件值和重算值 · 1 条')
    await expect(review.getByRole('table')).toHaveCount(0)
    await toggle.focus()
    await page.keyboard.press('Enter')
    await expect(review.getByRole('table')).toHaveAccessibleName(/第 2 条.*300001.SZ.*2025-12-30/)
    await expect(review.getByRole('cell')).toHaveText(['0.10 元', '+0.20 元', '0.83%', '+1.68%'])
    await review.scrollIntoViewIfNeeded()
    await screen(page, 'p17-differences')
    await resize(app, page, 426, 750)
    await review.scrollIntoViewIfNeeded()
    expect(await review.evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
    await screen(page, 'p17-differences-small')
    await toggle.click()
    await area.scrollIntoViewIfNeeded()
    await expect(row.getByRole('rowheader')).toContainText('2025-12-30')
    const [w, content] = await page.locator('.sheet-body').evaluate(e => [e.clientWidth, e.scrollWidth])
    expect(content).toBeLessThanOrEqual(w + 1)
    await screen(page, 'p17-reference-small')
    const left = () => row.locator('th').evaluate(e => e.getBoundingClientRect().left)
    const start = await left()
    await area.evaluate(e => {
      e.scrollLeft = e.scrollWidth
    })
    expect(await area.evaluate(e => e.scrollLeft)).toBeGreaterThan(0)
    expect(Math.abs((await left()) - start)).toBeLessThan(2)
    await preview.getByRole('button', { name: '关闭预览' }).click()
    await expect(preview).toHaveCount(0)
    expect(await page.evaluate(() => window.guanchao.dailyEditions())).toEqual([])
  } finally {
    await close()
  }
})
