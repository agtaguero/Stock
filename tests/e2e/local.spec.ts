import { createServer } from 'node:http'
import { once } from 'node:events'
import { expect, test, type Page } from '@playwright/test'
import { launch, resize, screen } from './fixture'

const head =
  'exchange,code,trade_date,open,high,low,close,pre_close,volume_shares,amount_yuan,adjustment\n'
const first = 'SZ,000001,20251229,11,13,10,12,11,360,4200,raw\n'
const second = 'SH,600000,20251230,12,14,11,13,12,172,2150,raw\n'
const revised = first.replace('10,12,', '10,13,')
async function choose(page: Page, text: string) {
  await page
    .getByLabel('选择历史日线文件')
    .setInputFiles({ name: 'example.csv', mimeType: 'text/csv', buffer: Buffer.from(text) })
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
    await expect(page.locator('.day-revised')).toContainText('收盘 12.00 → 13.00')
    await choose(page, head + second + first)
    await expect(page.locator('.local-preview')).toContainText('版本 #1 已收录')
    await expect(save).toHaveCount(0)
    await page.getByRole('button', { name: '关闭预览' }).click()
    await expect(page.locator('.day-revised')).toContainText('本版更正')
    await page.getByLabel('日线版本', { exact: true }).selectOption('1')
    await expect(page.getByLabel('选择历史证券')).toBeEnabled()
    await page.getByLabel('选择历史证券').selectOption('000001.SZ')
    await expect(page.locator('.daily-title')).toContainText('12.00')
    await expect(page.locator('.day-revised')).toHaveCount(0)
    const demo = await page.evaluate(() => window.guanchao.snapshot('10:33:01'))
    expect(demo.quotes.every(q => q.symbol.startsWith('DEMO'))).toBe(true)
  } finally {
    await session.close()
  }
  const again = await launch(parent)
  try {
    await open(again.page)
    await expect(again.page.locator('.day-revised')).toContainText('收盘 12.00 → 13.00')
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

test('two explicit synthetic probes use only the selected local model, with no silent retry', async ({}, info) => {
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
      const later = locate ? messages.length === 5 : messages.length !== 1
      const content = JSON.stringify({
        source: later ? 'B' : 'A',
        ...(locate ? { row: later ? 'R4' : 'R2' } : { value: later ? 105600 : 123400 }),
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
      expect(await page.evaluate(() => window.guanchao.dailyEditions())).toEqual([])
    } finally {
      await session.close()
    }
  } finally {
    service.closeAllConnections()
    service.close()
  }
})
