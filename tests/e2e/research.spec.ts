import { readFile } from 'node:fs/promises'
import { request } from 'node:https'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import type { ResearchCommand, ResearchStatus } from '@stock/contracts'
import { expect, test, type Page } from '@playwright/test'
import { demo, launch, resize, screen } from './fixture'
import { credentials, remote } from './local-service'

const desk = (page: Page) => page.getByRole('dialog', { name: '研究后台', exact: true })
const button = (page: Page, name: string) => desk(page).getByRole('button', { name, exact: true })
const tab = (page: Page, name: string) => desk(page).getByRole('radio', { name, exact: true })
const toggle = (page: Page, name: string) => desk(page).getByRole('switch', { name, exact: true })
const state = (page: Page) => page.evaluate(() => window.guanchao.research())

async function team(page: Page) {
  await demo(page)
  await page.keyboard.press('Control+2')
  await page.getByRole('button', { name: '研究后台', exact: true }).click()
  await expect(desk(page).locator('.rs-head')).toBeVisible()
}

test('七项独立选项、只保存、启动、暂停及跨重开报告', async ({}, info) => {
  const dir = info.outputPath('research')
  const { app, page, close } = await launch(dir)
  try {
    await team(page)
    await expect(button(page, '启动演练')).toBeDisabled()
    const switches = desk(page).getByRole('switch')
    await expect(switches).toHaveCount(7)
    for (const item of await switches.all()) {
      await expect(item).not.toBeChecked()
      await item.check()
    }
    await expect(desk(page).locator('.rs-details')).toContainText('实际发送 0 个字段')
    await desk(page).getByRole('combobox', { name: '接收方', exact: true }).selectOption('independent')
    await expect(button(page, '启动演练')).toBeDisabled()
    await expect(desk(page)).toContainText('C 队须单独授权')
    await desk(page).getByRole('combobox', { name: '接收方', exact: true }).selectOption('fixture')
    for (const item of (await switches.all()).slice(1)) await item.uncheck()
    await screen(page, 'plan')
    await button(page, '只保存').click()
    await expect(desk(page).locator('.rs-notice')).toContainText('已保存')
    const saved = await state(page)
    expect(saved.plan.phase).toBe('draft')
    expect(saved.plan.jobs).toEqual([])
    expect(saved.charges).toEqual([])
    expect(saved.requests + saved.expenseFen).toBe(0)
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '研究后台', exact: true }).click()
    await expect(toggle(page, '研究')).toBeChecked()
    await button(page, '启动演练').click()
    await expect(tab(page, '运行队列')).toBeChecked()
    await button(page, '暂停 A 队').click()
    await expect(desk(page).locator('.rs-online')).toContainText('已暂停')
    await button(page, '继续 A 队').click()
    await expect(desk(page).locator('.rs-job')).toHaveCount(2, { timeout: 16000 })
    await screen(page, 'queue')
    await expect(desk(page).locator('.rs-online')).toContainText('已完成', { timeout: 12000 })
    await tab(page, '研究报告').click()
    await expect(desk(page).locator('.rs-report')).toHaveCount(2)
    await expect(desk(page)).toContainText('3,650 万元（16.48%）')
    await screen(page, 'reports')
    await desk(page).getByText('核对证据与时点').last().click()
    await expect(desk(page)).toContainText('18,500,000,000 分')
    await expect(desk(page)).toContainText('11:12:08')
    await tab(page, '日志').click()
    await expect(desk(page).getByText(/未重复立题/)).toHaveCount(2)
    await resize(app, page, 780, 630)
    await tab(page, '研究报告').click()
    await screen(page, 'reports-compact')
    await expect(desk(page)).toBeVisible()
  } finally {
    await close()
  }
  const next = await launch(dir)
  try {
    await next.page.locator('#settings-backend').click()
    await next.page.locator('.rs-entry').click()
    await expect(desk(next.page).locator('.rs-report')).toHaveCount(2)
    const result = await state(next.page)
    expect(result.plan.phase).toBe('completed')
    expect(result.requests + result.expenseFen).toBe(0)
  } finally {
    await next.close()
  }
})

test('截断、保留占用、停止、只核账与撤回权限', async ({}, info) => {
  const { page, close } = await launch(info.outputPath('billing'))
  try {
    await team(page)
    await toggle(page, '研究').check()
    await toggle(page, '额外付费').check()
    await desk(page).getByLabel('模拟月上限').selectOption('500')
    await desk(page).getByLabel('演练场景').selectOption('partial')
    await button(page, '启动演练').click()
    await expect(button(page, '核对回执')).toBeVisible()
    expect((await state(page)).balance.unknownFen).toBe(200)
    await tab(page, '账单').click()
    await screen(page, 'billing')
    await button(page, '停止计划').click()
    await expect(desk(page)).toContainText('迟到回执只核账')
    await button(page, '确认停止').click()
    await expect(desk(page).locator('.rs-online')).toContainText('已停止')
    await button(page, '核对回执').click()
    // The pending view also hides the button. Wait for the actual acknowledgement.
    await expect(tab(page, '运行队列')).toBeChecked()
    await expect(desk(page).locator('.rs-meta')).toContainText('本月模拟已结算¥1.20')
    await expect(button(page, '核对回执')).toHaveCount(0)
    const ended = await state(page)
    expect(ended.balance.settledFen).toBe(120)
    expect(ended.balance.unknownFen).toBe(0)
    expect(ended.plan.phase).toBe('stopped')
    expect(ended.plan.jobs[0].report).toBeNull()
    expect(ended.requests + ended.expenseFen).toBe(0)
    await button(page, '撤回授权').click()
    await button(page, '确认撤回').click()
    await expect(desk(page).locator('.rs-online')).toContainText('已撤权')
    await tab(page, '计划与授权').click()
    await expect(toggle(page, '研究')).not.toBeChecked()
    await expect(toggle(page, '额外付费')).not.toBeChecked()
  } finally {
    await close()
  }
})

for (const background of [false, true]) {
  test(
    '关闭最后一个本机窗口后' + (background ? '任务完成并自动退出' : '未授权的任务暂停'),
    async ({}, info) => {
      const dir = info.outputPath('closing')
      const { page, app, close } = await launch(dir)
      try {
        await team(page)
        await toggle(page, '研究').check()
        if (background) await toggle(page, '关窗后继续').check()
        await button(page, '启动演练').click()
        await expect(tab(page, '运行队列')).toBeChecked()
        await Promise.all([
          app.waitForEvent('close', { timeout: 30000 }),
          app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()),
        ])
      } finally {
        await close()
      }
      const next = await launch(dir)
      try {
        await team(next.page)
        const result = await state(next.page)
        expect(result.plan.id).toBe(1)
        expect(result.plan.phase).toBe(background ? 'completed' : 'paused')
        expect(result.plan.jobs.filter(j => j.report)).toHaveLength(background ? 2 : 0)
        expect(result.charges.filter(c => c.stage === 'settled')).toHaveLength(background ? 2 : 0)
        expect(result.requests + result.expenseFen).toBe(0)
      } finally {
        await next.close()
      }
    },
  )
}

async function connect(page: Page, port: number, secret: string) {
  await page.locator('#settings-backend').click()
  await page.getByPlaceholder('https://host.example.org:9218').fill('https://127.0.0.1:' + port)
  await page.locator('input[type=password]').fill(secret)
  await page.getByRole('button', { name: '验证并连接' }).click()
  await team(page)
  await expect(desk(page).locator('.rs-title')).toContainText('独立 Linux')
}

async function inspect(port: number, secret: string, cert: string, command?: ResearchCommand) {
  const ca = await readFile(cert)
  const payload = command ? JSON.stringify(command) : ''
  return new Promise<ResearchStatus>((resolve, reject) => {
    request(
      'https://127.0.0.1:' + port + '/v1/research' + (command ? '/commands' : ''),
      {
        ca,
        method: command ? 'POST' : 'GET',
        signal: AbortSignal.timeout(6000),
        headers: {
          Authorization: 'Bearer ' + secret,
          ...(command
            ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload),
                'X-Stock-Window': randomUUID(),
              }
            : {}),
        },
      },
      res => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', d => {
          body += d
        })
        res.on('end', () => {
          if (res.statusCode !== 200) return reject(new Error('Cannot read research state'))
          try {
            resolve(JSON.parse(body))
          } catch {
            reject(new Error('Invalid research state'))
          }
        })
        res.on('error', reject)
      },
    )
      .on('error', reject)
      .end(payload)
  })
}

test('独立后台只在授权时跨关窗继续，桌面退出不终止该服务', async ({}, info) => {
  const root = info.outputPath('remote')
  const { cert, key, auth, secret, data } = await credentials(root)
  const server = await remote(data, cert, key, auth)
  const { port } = server.ready
  try {
    const client = await launch(info.outputPath('client'), cert)
    try {
      await connect(client.page, port, secret)
      await toggle(client.page, '研究').check()
      await toggle(client.page, '关窗后继续').check()
      await button(client.page, '启动演练').click()
      await expect(tab(client.page, '运行队列')).toBeChecked()
    } finally {
      await client.close()
    }
    await expect
      .poll(async () => (await inspect(port, secret, cert)).plan.phase, { timeout: 22000 })
      .toBe('completed')
    const after = await inspect(port, secret, cert)
    expect(after.plan.jobs.filter(j => j.report)).toHaveLength(2)
    const second = await launch(info.outputPath('second'), cert)
    try {
      await connect(second.page, port, secret)
      await tab(second.page, '计划与授权').click()
      await toggle(second.page, '关窗后继续').uncheck()
      await button(second.page, '启动演练').click()
      await expect(tab(second.page, '运行队列')).toBeChecked()
    } finally {
      await second.close()
    }
    const final = await inspect(port, secret, cert)
    expect(final.plan.phase).toBe('paused')
    expect(final.previous).toContain(after.plan.id)
    expect(server.child.exitCode).toBeNull()
  } finally {
    await server.stop()
  }
})

test('断线停止必须等待回执，重开应用只查状态，原操作号可安全重试', async ({}, info) => {
  const { cert, key, auth, secret, data } = await credentials(info.outputPath('offline'))
  let server = await remote(data, cert, key, auth)
  const { port } = server.ready
  try {
    const folder = info.outputPath('client')
    let id = ''
    const { page, close } = await launch(folder, cert)
    try {
      await connect(page, port, secret)
      await toggle(page, '研究').check()
      await toggle(page, '关窗后继续').check()
      await desk(page).getByLabel('演练场景').selectOption('unknown')
      await button(page, '启动演练').click()
      await expect(button(page, '核对回执')).toBeVisible()
      await server.stop()
      await button(page, '停止计划').click()
      await button(page, '确认停止').click()
      const waiting = desk(page).locator('.rs-pending')
      await expect(waiting).toContainText('等待后台确认')
      await expect(button(page, '原号重试')).toBeVisible()
      id = (await waiting.innerText()).match(/操作号 ([0-9a-f]{8})/)![1]
      await expect(desk(page).locator('.rs-online')).not.toContainText('已停止')
      await screen(page, 'pending')
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: '研究后台', exact: true }).click()
      server = await remote(data, cert, key, auth, port)
      await expect(waiting).toContainText(id, { timeout: 18000 })
      expect((await inspect(port, secret, cert)).plan.phase).toBe('running')
    } finally {
      await close()
    }
    const next = await launch(folder, cert)
    try {
      const page = next.page
      // This is a fresh local connection. The remote intent cannot leak into it.
      const local = await state(page)
      expect(local.location).toBe('local')
      expect(local.plan.phase).toBe('draft')
      await connect(page, port, secret)
      await expect(desk(page).locator('.rs-pending')).toContainText(id)
      expect((await inspect(port, secret, cert)).plan.phase).toBe('running')
      await button(page, '原号重试').click()
      await expect(desk(page).locator('.rs-online')).toContainText('已停止')
      await expect(desk(page).locator('.rs-summary')).toContainText(id)
      const final = await inspect(port, secret, cert)
      expect(final.history.filter(entry => entry.operation?.startsWith(id))).toHaveLength(1)
      expect(final.charges).toHaveLength(1)
      expect(final.plan.jobs[0].report).toBeNull()
      expect(
        await page.evaluate(() =>
          Object.keys(localStorage).some(k => k.startsWith('stock.offline.research.pending.')),
        ),
      ).toBe(false)
    } finally {
      await next.close()
    }
  } finally {
    await server.stop()
  }
})

test('深色大字下研究面板和确认操作可以在最小窗口用键盘访问', async ({}, info) => {
  const { page, app, close } = await launch(info.outputPath('narrow'))
  try {
    await demo(page)
    await page.keyboard.press('Control+,')
    await page.getByRole('radio', { name: '深色' }).click()
    await page.getByRole('radio', { name: '130%' }).click()
    await page.getByRole('checkbox', { name: '减少动态效果' }).check()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+2')
    const entry = page.getByRole('button', { name: '研究后台', exact: true })
    await entry.focus()
    await page.keyboard.press('Enter')
    await expect(toggle(page, '研究')).toBeVisible()
    await resize(app, page, 426, 460)
    await toggle(page, '研究').focus()
    await page.keyboard.press('Space')
    await expect(toggle(page, '研究')).toBeChecked()
    await screen(page, 'plan-narrow')
    const fits = () =>
      desk(page)
        .locator('.sheet-body, .actions')
        .evaluateAll(elements => elements.every(e => e.scrollWidth <= e.clientWidth + 1))
    await expect.poll(fits).toBe(true)
    await button(page, '启动演练').press('Enter')
    await button(page, '暂停 A 队').press('Enter')
    await expect(desk(page).locator('.rs-online')).toContainText('已暂停')
    for (const name of ['运行队列', '账单', '研究报告', '日志', '计划与授权']) {
      await tab(page, name).press('Enter')
      await expect(tab(page, name)).toBeChecked()
      await expect.poll(fits).toBe(true)
    }
    await button(page, '撤回研究').press('Enter')
    await expect(button(page, '确认撤回')).toBeVisible()
    await screen(page, 'revoke-narrow')
    await expect.poll(fits).toBe(true)
    await button(page, '确认撤回').press('Enter')
    await expect(desk(page).locator('.rs-online')).toContainText('已撤权')
    await page.keyboard.press('Escape')
    await expect(entry).toBeFocused()
  } finally {
    await close()
  }
})

test('独立后台在预留和发出两个断点突然退出，不重发、不重复扣款', async ({}, info) => {
  const { cert, key, auth, secret, data } = await credentials(info.outputPath('power-loss'))
  let server = await remote(data, cert, key, auth)
  const { port } = server.ready
  const status = () => inspect(port, secret, cert)
  const post = (cmd: ResearchCommand) => inspect(port, secret, cert, cmd)
  async function crash() {
    const stopped = once(server.child, 'exit')
    const instance = server.ready.instance
    server.child.kill('SIGKILL')
    await stopped
    server = await remote(data, cert, key, auth, port)
    expect(server.ready.instance).not.toBe(instance)
  }
  async function waitForStage(stage: string) {
    await expect
      .poll(async () => (await status()).plan.jobs[0]?.stage, { intervals: [50, 100], timeout: 12000 })
      .toBe(stage)
  }
  try {
    const initial = await status()
    const start: ResearchCommand = {
      operation: randomUUID(),
      location: 'server',
      database: initial.database,
      revision: initial.plan.revision,
      action: 'start',
      options: { permissions: { research: true, background: true, pay: true }, budgetFen: 500 },
    }
    const started = await post(start)
    await waitForStage('reserved')
    await crash()
    const first = await status()
    expect(first.database).toBe(initial.database)
    expect(first.charges).toHaveLength(1)
    expect(first.charges[0].stage).toBe('released')
    expect(first.balance.remainingFen).toBe(500)
    await waitForStage('sent')
    await crash()
    const second = await post(start)
    expect(second.receipt).toEqual(started.receipt)
    expect(second.plan.id).toBe(started.plan.id)
    expect(second.plan.jobs[0].stage).toBe('unknown')
    expect(second.balance.unknownFen).toBe(200)
    expect(second.balance.remainingFen).toBe(300)
    expect(second.charges).toHaveLength(2)
    const settle: ResearchCommand = {
      operation: randomUUID(),
      database: initial.database,
      location: 'server',
      revision: second.plan.revision,
      action: 'reconcile',
    }
    const receipt = (await post(settle)).receipt
    expect((await post(settle)).receipt).toEqual(receipt)
    await expect.poll(async () => (await status()).plan.phase, { timeout: 18000 }).toBe('completed')
    const result = await status()
    expect(result.charges.filter(c => c.stage === 'settled')).toHaveLength(2)
    expect(result.charges.filter(c => c.stage === 'released')).toHaveLength(1)
    expect(result.balance.settledFen).toBe(240)
    expect(result.balance.remainingFen).toBe(260)
    expect(result.balance.unresolved).toBe(0)
    expect(result.plan.jobs.filter(j => j.report)).toHaveLength(2)
    expect(result.requests + result.expenseFen).toBe(0)
  } finally {
    await server.stop()
  }
})

test('金额单位不符不写结论，保留已结模拟费用和核验日志', async ({}, info) => {
  const { page, close } = await launch(info.outputPath('mismatch'))
  try {
    await team(page)
    await toggle(page, '研究').check()
    await toggle(page, '额外付费').check()
    await desk(page).getByLabel('模拟月上限').selectOption('500')
    await desk(page).getByLabel('演练场景').selectOption('mismatch')
    await button(page, '启动演练').click()
    await expect(desk(page).locator('.rs-notice')).toContainText('未通过证据核验')
    await expect(desk(page).locator('.rs-job')).toContainText('证据不符')
    await expect(desk(page).locator('.rs-job')).toContainText('已结算 ¥1.20')
    await screen(page, 'mismatch')
    await tab(page, '研究报告').click()
    await expect(desk(page).locator('.rs-report')).toHaveCount(0)
    await tab(page, '日志').click()
    await expect(desk(page).locator('.rs-log')).toContainText('未采用该回答')
    const end = await state(page)
    expect(end.requests + end.expenseFen).toBe(0)
    expect(end.balance.settledFen).toBe(120)
  } finally {
    await close()
  }
})

test('副窗无控制权，过期指令得到明确拒绝且不能覆盖新的计划', async ({}, info) => {
  const { page, app, close } = await launch(info.outputPath('secondary'))
  try {
    await demo(page)
    await page.locator('#multi-screen').click()
    await page.getByRole('radio', { name: '跟随主窗' }).click()
    const event = app.waitForEvent('window')
    await page.getByRole('button', { name: /新开副窗/ }).click()
    const child = await event
    await expect(child.locator('.desktop')).toHaveAttribute('data-symbol', 'DEMO01')
    const current = await state(page)
    const revoke: ResearchCommand = {
      database: current.database,
      location: current.location,
      action: 'revoke',
      revision: current.plan.revision,
      operation: randomUUID(),
    }
    await expect(state(child)).rejects.toThrow('主窗口')
    await expect(child.evaluate(c => window.guanchao.researchCommand(c), revoke)).rejects.toThrow(
      '主窗口',
    )
    await child.close()
    expect((await state(page)).plan.revision).toBe(0)
    await page.keyboard.press('Control+k')
    await page.getByRole('combobox').fill('研究后台')
    await page.keyboard.press('Enter')
    await expect(toggle(page, '研究')).toBeVisible()
    await toggle(page, '研究').check()
    await button(page, '只保存').click()
    await expect(desk(page).locator('.rs-notice')).toContainText('已保存')
    const stale = await page.evaluate(cmd => window.guanchao.researchCommand(cmd), revoke)
    expect(stale).toEqual({ refusal: expect.stringContaining('状态已经变更') })
    expect((await state(page)).plan.options.permissions.research).toBe(true)
  } finally {
    await close()
  }
})

test('跨 22 轮翻查旧报告、账单和日志，历史查看不改变当前待核任务', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('archive'))
  try {
    await team(page)
    await toggle(page, '研究').check()
    await toggle(page, '额外付费').check()
    await desk(page).getByLabel('模拟月上限').selectOption('500')
    await button(page, '启动演练').click()
    await expect(desk(page).locator('.rs-online')).toContainText('已完成', { timeout: 18000 })
    const original = await state(page)
    expect(original.balance.settledFen).toBe(240)
    const active = await page.evaluate(async () => {
      let current = await window.guanchao.research()
      async function issue(action: 'start' | 'stop') {
        const result = await window.guanchao.researchCommand({
          action,
          database: current.database,
          location: current.location,
          operation: crypto.randomUUID(),
          revision: current.plan.revision,
          ...(action === 'start'
            ? {
                options: {
                  permissions: {
                    research: true,
                    send: false,
                    background: false,
                    pay: true,
                    search: false,
                    writeTools: false,
                    trade: false,
                  },
                  scenario: 'partial' as const,
                  budgetFen: 500,
                  recipient: 'fixture' as const,
                  minutes: 5,
                },
              }
            : {}),
        })
        if ('refusal' in result) throw new Error(result.refusal)
        current = result
      }
      for (let i = 0; i < 20; i++) {
        await issue('start')
        await issue('stop')
      }
      await issue('start')
      return current.plan.id
    })
    expect(active).toBe(22)
    await expect(button(page, '核对回执')).toBeVisible()
    const live = await state(page)
    expect(live.balance.unknownFen).toBe(200)
    expect(live.previous).toHaveLength(20)
    await tab(page, '研究报告').click()
    await button(page, '更早一页').click()
    await expect(desk(page).locator('.rs-report')).toHaveCount(2)
    await expect(button(page, '核对回执')).toHaveCount(0)
    await expect(button(page, '停止计划')).toHaveCount(0)
    await expect(desk(page).getByLabel('查看计划记录')).toHaveValue('1')
    await tab(page, '账单').click()
    await expect(desk(page)).toContainText('本计划已结算¥2.40')
    await expect(desk(page)).toContainText('仍待核对¥0.00')
    await expect(desk(page).locator('.rs-charge')).toHaveCount(2)
    await expect(desk(page)).not.toContainText('A-22-1')
    await screen(page, 'archive')
    await tab(page, '日志').click()
    await expect(desk(page).getByText(/未重复立题/)).toHaveCount(2)
    await resize(app, page, 426, 460)
    await button(page, '较新一页').click()
    await expect(desk(page).getByLabel('查看计划记录')).toHaveValue('21')
    await expect(desk(page)).toContainText('计划 #21 · 操作与任务日志')
    await desk(page).getByLabel('查看计划记录').selectOption('2')
    await expect(desk(page)).toContainText('计划 #2 · 操作与任务日志')
    await button(page, '返回当前计划').click()
    await expect(button(page, '核对回执')).toBeVisible()
    await tab(page, '账单').click()
    await expect(desk(page)).toContainText('A-22-1')
    const after = await state(page)
    expect(after.plan).toEqual(live.plan)
    expect(after.balance).toEqual(live.balance)
    expect(after.charges).toEqual(live.charges)
  } finally {
    await close()
  }
})

test('按任务核账区分限流释放、已发出和报告数', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('attempts'))
  try {
    await resize(app, page, 1366, 900)
    await team(page)
    await toggle(page, '研究').check()
    await toggle(page, '额外付费').check()
    await desk(page).getByLabel('模拟月上限').selectOption('500')
    await desk(page).getByLabel('演练场景').selectOption('limited')
    await button(page, '启动演练').click()
    await expect(desk(page).locator('.rs-online')).toContainText('已完成', { timeout: 26000 })
    const before = await state(page)
    await tab(page, '账单').click()
    const bill = desk(page).getByRole('region', { name: '按任务核账' })
    await expect(bill).toContainText('2 项任务 · 尝试 3 次')
    await expect(bill).toContainText('已发出 2 次 · 未发出已释放 1 次')
    await expect(bill).toContainText('已结算 ¥2.40')
    await expect(bill.locator('details')).toHaveCount(2)
    await expect(desk(page).locator('.rs-charge')).toHaveCount(3)
    const first = bill.locator('details').first()
    await first.locator('summary').press('Enter')
    await expect(first).toContainText('发出前已释放1 次 · ¥2.00')
    await expect(first).toContainText('研究报告已封存')
    await bill.evaluate(el => el.scrollIntoView({ block: 'center' }))
    await screen(page, 'attempt-plan')
    await resize(app, page, 426, 680)
    await first.locator('summary').scrollIntoViewIfNeeded()
    expect(await bill.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true)
    const after = await state(page)
    expect(after.plan).toEqual(before.plan)
    expect(after.charges).toEqual(before.charges)
    expect(after.balance).toEqual(before.balance)
    expect(after.requests + after.expenseFen).toBe(0)
  } finally {
    await close()
  }
})
