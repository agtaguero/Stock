import { expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { restartChild } from '../performance/linux.mjs'
import { readdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { at, demo, launch, moment, resize, screen } from './fixture'

test('follow and time lock share a single backend, clock and independent windows', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('profile'))
  try {
    const visible = () =>
      app.evaluate(
        ({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(win => win.isVisible()).length,
      )
    await expect.poll(visible, { timeout: 10000 }).toBe(1)
    await demo(page)
    async function secondary(mode: string) {
      await page.locator('#multi-screen').click()
      await page.getByRole('radio', { name: mode }).click()
      const event = app.waitForEvent('window')
      await page.getByRole('button', { name: /新开副窗/ }).click()
      const child = await event
      await at(child, 'DEMO01', '14:32:08')
      return child
    }
    const follow = await secondary('跟随主窗')
    const pinned = await secondary('锁定时间')
    await expect.poll(visible, { timeout: 10000 }).toBe(3)
    await page.getByTestId('watch-DEMO03').click()
    await at(page, 'DEMO03', '14:32:08')
    await at(follow, 'DEMO03', '14:32:08')
    await at(pinned, 'DEMO03', '14:32:08')
    await page.locator('#time-display').click()
    await page.getByLabel('回看时间').fill('10:32:59')
    await page.getByRole('button', { name: '开始回看' }).click()
    await at(follow, 'DEMO03', '10:32:59')
    await at(pinned, 'DEMO03', '14:32:08')
    await page.getByTestId('watch-DEMO01').click()
    await at(follow, 'DEMO01', '10:32:59')
    await at(pinned, 'DEMO01', '14:32:08')
    await expect(pinned.locator('.window-status')).toContainText('锁定时间')
    await page.getByRole('button', { name: '回到现在', exact: true }).click()
    await at(follow, 'DEMO01', '14:32:08')
    const states = await Promise.all(
      [page, follow, pinned].map(p => p.evaluate(() => window.guanchao.status())),
    )
    expect(new Set(states.map(s => s.instance)).size).toBe(1)
    expect(states.every(s => s.subscriptions === 0)).toBe(true)
    await follow.close()
    await pinned.close()
    await expect.poll(() => app.windows().length).toBe(1)
  } finally {
    await close()
  }
})

test('a saved crossing produces one local receipt, only visible after its timestamp', async ({}, info) => {
  const { page, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    await page.getByRole('button', { name: '设置提醒', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('radio', { name: '成交量', exact: true }).click()
    await dialog.getByLabel('成交量阈值').fill('22231601')
    await dialog.getByRole('button', { name: '添加', exact: true }).click()
    await expect(dialog).toContainText('22,231,601')
    const savedRule = dialog.locator('.alert-rule')
    await expect(savedRule).toContainText('等待播放')
    await expect(savedRule.getByRole('checkbox')).toBeChecked()
    await page.keyboard.press('Escape')
    const live = () => page.evaluate(async () => (await window.guanchao.status()).subscriptions)
    for (let trial = 0; trial < 2; trial++) {
      if (trial) await moment(page, '盘中 14:32:08')
      await page.getByRole('button', { name: '播放演示', exact: true }).click()
      await expect.poll(live).toBe(1)
      await page.waitForFunction(
        () => (document.querySelector<HTMLElement>('.desktop')?.dataset.at ?? '') >= '14:32:16',
      )
      await page.getByRole('button', { name: '暂停演示', exact: true }).click()
      await expect.poll(live).toBe(0)
    }
    await page.getByRole('button', { name: '设置提醒', exact: true }).click()
    await expect(dialog.locator('.notice-history li')).toHaveCount(1)
    await expect(dialog.locator('.notice-history li')).toContainText('14:32:16')
    await expect(savedRule).toContainText('单次提醒已结束')
    await expect(savedRule).toContainText('上次触发 14:32:16')
    await expect(savedRule.getByRole('checkbox')).not.toBeChecked()
    await expect(savedRule.getByRole('checkbox')).toBeDisabled()
    await screen(page, 'alert-receipt')
    await page.keyboard.press('Escape')
    await moment(page, '10:33:00')
    await page.locator('#time-display').click()
    await dialog.getByText('查看测试提醒记录').click()
    await expect(dialog.locator('.notice-history')).toContainText('还没有触发记录')
    await expect(page.getByRole('dialog', { name: /澄远动力 · 提醒/ })).not.toContainText('22,231,601')
    expect(await page.evaluate(() => window.guanchao.notices('personal', '17:20:00'))).toEqual([])
  } finally {
    await close()
  }
})

test('group changes survive an online backup, CLI restore and fresh launch', async ({}, info) => {
  const original = await launch(info.outputPath('origin'))
  const local = join(original.home, 'local')
  const destination = info.outputPath('restored')
  const root = join(destination, 'new', 'local')
  const binary = process.env.GUANCHAO_APP
  const executable = binary
    ? join(dirname(binary), 'resources/backend/stock-server')
    : resolve('.venv/bin/python')
  const args = binary ? [] : ['-m', 'apps.server']
  const read = () => original.page.evaluate(() => window.guanchao.preferences('demo'))
  let saved: Awaited<ReturnType<typeof read>>
  try {
    const { page } = original
    await demo(page)
    const group = (await read()).groups[0].name
    await page.locator('#group-menu').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: '新建分组' }).click()
    await dialog.getByLabel('分组名称').fill('观察中')
    await dialog.getByLabel('分组名称').press('Enter')
    await dialog.getByRole('button', { name: group + ' 13', exact: true }).click()
    await dialog.getByLabel('北榆食品 移至分组').selectOption({ label: '观察中' })
    await dialog.getByRole('button', { name: '上移 松云材料' }).click()
    await dialog.getByRole('button', { name: '移除 白杉光学' }).click()
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    saved = await read()
    expect(saved.groups[0].symbols[0]).toBe('DEMO02')
    expect(saved.groups[0].symbols).not.toContain('DEMO03')
    expect(saved.groups.at(-1)?.symbols).toEqual(['DEMO04'])
    await page.locator('#settings-backend').click()
    await dialog.getByRole('button', { name: '创建备份' }).click()
    await expect(dialog).toContainText('已备份并核验 0 个历史批次')
    const [copy] = await readdir(join(local, 'backups'))
    execFileSync(
      executable,
      [...args, '--data-dir', root, '--restore-from', join(local, 'backups', copy)],
      { stdio: 'pipe', timeout: 20000 },
    )
  } finally {
    await original.close()
  }
  const restored = await launch(destination)
  try {
    await expect(restored.page.getByText('从第一只自选股开始')).toBeVisible()
    expect(await restored.page.evaluate(() => window.guanchao.preferences('demo'))).toEqual(saved)
  } finally {
    await restored.close()
  }
})

test('large text, dark theme, reduced motion and keyboard access stay usable in narrow windows', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    await page.keyboard.press('Control+,')
    await page.getByRole('radio', { name: '深色' }).click()
    await page.getByRole('radio', { name: '130%' }).click()
    await page.getByRole('checkbox', { name: '减少动态效果' }).check()
    await page.keyboard.press('Escape')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduced')
    for (const [w, h] of [
      [1440, 900],
      [1180, 757],
      [930, 680],
      [780, 680],
      [440, 720],
      [430, 720],
      [426, 620],
    ]) {
      await resize(app, page, w, h)
      await at(page, 'DEMO01', '14:32:08')
      await expect(page.getByTestId('headline')).toBeInViewport()
      await expect(page.locator('#workspace-search')).toBeInViewport()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await screen(page, 'dark-' + w)
      const chart = page.locator('.financial-chart')
      await expect(chart.locator('.chart-end b')).toHaveText('35.58')
      await expect(chart.locator('.chart-reference')).toHaveText('昨收 34.90')
      const collisions = await chart.evaluate(el => {
        const tags = Array.from(
          el.querySelectorAll('.chart-end b, .average-label, .chart-tick, .chart-reference'),
        )
        const bounds = el.getBoundingClientRect()
        return tags.flatMap((tag, i) => {
          const a = tag.getBoundingClientRect()
          if (a.right > bounds.right || a.left < bounds.left) return ['clipped ' + tag.textContent]
          return tags.slice(i + 1).flatMap(peer => {
            const b = peer.getBoundingClientRect()
            return a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom
              ? [tag.textContent + ' / ' + peer.textContent]
              : []
          })
        })
      })
      expect(collisions, 'price labels at width ' + w).toEqual([])
    }
    await page.keyboard.press('Control+k')
    await page.getByRole('combobox').fill('松云')
    await page.keyboard.press('Enter')
    await at(page, 'DEMO02', '14:32:08')
    await page.keyboard.press('w')
    await expect(page.getByTestId('why-panel')).toBeInViewport()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('why-panel')).not.toBeVisible()
  } finally {
    await close()
  }
})

test('playback reuses history and follows a new stock, chart period and comparison without rewinding', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    await app.evaluate(() => {
      const base = globalThis.fetch
      const calls: string[] = []
      Reflect.set(globalThis, 'detailReads', calls)
      globalThis.fetch = async (...args: Parameters<typeof fetch>) => {
        const url = new URL(String(args[0]))
        if (url.pathname.startsWith('/v1/detail/')) {
          calls.push(url.pathname.split('/').at(-1) + '/' + url.searchParams.get('period'))
        }
        return base(...args)
      }
    })
    const reads = () => app.evaluate(() => Reflect.get(globalThis, 'detailReads') as string[])
    async function advance(symbol: string, after: string) {
      await page.waitForFunction(
        ({ symbol, after }) => {
          const desktop = document.querySelector<HTMLElement>('.desktop')
          const time = desktop?.dataset.at
          const label = document.querySelector('[data-testid=headline]')?.getAttribute('aria-label')
          return desktop?.dataset.symbol === symbol && !!time && time > after && label?.endsWith(time)
        },
        { symbol, after },
      )
      const time = await page.locator('.desktop').getAttribute('data-at')
      expect(time! > after).toBe(true)
      return time!
    }
    const play = page.getByRole('button', { name: '播放演示', exact: true })
    await play.click()
    const first = await advance('DEMO01', '14:32:08')
    const time = await advance('DEMO01', first)
    expect(await reads()).toEqual([])
    await page.getByTestId('watch-DEMO03').click()
    const current = await advance('DEMO03', time)
    expect(await reads()).toEqual(['DEMO03/1d'])
    await page.getByRole('radio', { name: '日 K', exact: true }).click()
    const day = await advance('DEMO03', current)
    await advance('DEMO03', day)
    expect(await reads()).toEqual(['DEMO03/1d', 'DEMO03/day'])
    await page.getByRole('button', { name: '暂停演示', exact: true }).click()
    await page.locator('#compare').click()
    await page.getByText('四股演示 · 14:32:00', { exact: true }).click()
    await at(page, 'DEMO01', '14:32:00')
    const before = await reads()
    await play.click()
    const compared = await advance('DEMO01', '14:32:00')
    await advance('DEMO01', compared)
    expect(await reads()).toEqual(before)
    await page.getByRole('button', { name: '暂停演示', exact: true }).click()
    await expect
      .poll(() => page.evaluate(async () => (await window.guanchao.status()).subscriptions))
      .toBe(0)
  } finally {
    await close()
  }
})

test('a lost snapshot during recovery keeps the requested playback and resumes just once', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    const area = page.locator('.desktop')
    const subscriptions = () => page.evaluate(async () => (await window.guanchao.status()).subscriptions)
    await page.getByRole('button', { name: '播放演示', exact: true }).click()
    await expect.poll(subscriptions).toBe(1)
    await expect(area).not.toHaveAttribute('data-at', '14:32:08')
    // The service has restarted just as the heartbeat requested a fresh
    // snapshot. Reproduce a second interruption before that read completes.
    await app.evaluate(({ BrowserWindow }) => {
      const original = globalThis.fetch
      const reset = () => {
        globalThis.fetch = original
      }
      Reflect.set(globalThis, 'restoreSnapshot', reset)
      globalThis.fetch = async (...args: Parameters<typeof fetch>) => {
        if (new URL(String(args[0])).pathname === '/v1/snapshot')
          throw new Error('fixture: snapshot unavailable during restart')
        return original(...args)
      }
      BrowserWindow.getAllWindows()[0]!.webContents.send('stock:health', true, true)
    })
    await expect(page.locator('.status-strip')).toBeVisible()
    const previous = await area.getAttribute('data-at')
    await app.evaluate(() => Reflect.get(globalThis, 'restoreSnapshot')())
    await expect(page.getByRole('button', { name: '暂停演示', exact: true })).toBeVisible({
      timeout: 5000,
    })
    await expect(area).not.toHaveAttribute('data-at', previous!)
    await expect(page.locator('.status-strip')).toHaveCount(0)
    await expect.poll(subscriptions).toBe(1)
    await page.getByRole('button', { name: '暂停演示', exact: true }).click()
    await expect.poll(subscriptions).toBe(0)
    const paused = await area.getAttribute('data-at')
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]!.webContents.send('stock:health', true, true)
    })
    await expect(page.getByRole('button', { name: '播放演示', exact: true })).toBeVisible()
    await expect(area).toHaveAttribute('data-at', paused!)
    expect(await subscriptions()).toBe(0)
  } finally {
    await close()
  }
})

test('a delayed health reply cannot reinstate a terminated local backend', async ({}, info) => {
  test.skip(process.platform !== 'linux', 'The child ownership check requires Linux /proc.')
  const session = await launch(info.outputPath('profile'))
  const { app, page, close } = session
  try {
    await demo(page)
    const original = await page.evaluate(() => window.guanchao.status())
    await app.evaluate(() => {
      const base = globalThis.fetch
      globalThis.fetch = async (...args: Parameters<typeof fetch>) => {
        const res = await base(...args)
        if (new URL(res.url).pathname !== '/v1/health') return res
        globalThis.fetch = base
        const body = await res.text()
        await new Promise<void>(done => Reflect.set(globalThis, 'releaseHealth', done))
        return new Response(body, { status: res.status, headers: res.headers })
      }
    })
    const pending = page.evaluate(async () => {
      try {
        return (await window.guanchao.status()).instance
      } catch {
        return null
      }
    })
    await expect.poll(() => app.evaluate(() => Reflect.has(globalThis, 'releaseHealth'))).toBe(true)
    const pid = restartChild(session)
    await expect.poll(() => existsSync('/proc/' + pid), { timeout: 12000 }).toBe(false)
    await app.evaluate(() => Reflect.get(globalThis, 'releaseHealth')())
    expect(await pending).not.toBe(original.instance)
    await expect
      .poll(
        () =>
          page.evaluate(async () => {
            try {
              const current = await window.guanchao.status()
              return current.location === 'local' && current.instance !== '' && current.database
            } catch {
              return null
            }
          }),
        { timeout: 18000 },
      )
      .toBe(original.database)
    expect((await page.evaluate(() => window.guanchao.status())).instance).not.toEqual(original.instance)
    await page.getByRole('button', { name: '播放演示', exact: true }).click()
    await expect(page.locator('.desktop')).not.toHaveAttribute('data-at', '14:32:08')
  } finally {
    await close()
  }
})

test('a temporary health read failure preserves the paused clock and the live subscription', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('profile'))
  try {
    await demo(page)
    const infoNow = () => page.evaluate(() => window.guanchao.status())
    const first = await infoNow()
    const banner = page.locator('.status-strip')
    const area = page.locator('.desktop')
    // A live tick may dismiss a failed probe before Playwright's next poll.
    // Keep the actual rendered text, as well as the two real heartbeat edges.
    const observed = await page.evaluateHandle(() => {
      const messages: string[] = []
      const events: boolean[] = []
      const observer = new MutationObserver(() => {
        const text = document.querySelector('.status-strip')?.textContent
        if (text && messages.at(-1) !== text) messages.push(text)
      })
      observer.observe(document.body, { childList: true, subtree: true, characterData: true })
      const off = window.guanchao.onServer(online => events.push(online))
      return {
        events,
        messages,
        close: () => {
          observer.disconnect()
          off()
        },
      }
    })
    const failHealth = async (playing: boolean) => {
      await observed.evaluate(log => {
        log.events.length = 0
        log.messages.length = 0
      })
      // Drop only the health response. Real API data and sockets keep flowing.
      // Observe the ordinary heartbeat, without injecting any renderer events.
      await app.evaluate(() => {
        const original = globalThis.fetch
        Reflect.set(globalThis, 'restoreAfterHealthFailure', () => {
          globalThis.fetch = original
        })
        globalThis.fetch = async (...args: Parameters<typeof fetch>) => {
          if (new URL(String(args[0])).pathname === '/v1/health')
            throw new Error('fixture: health response unavailable')
          return original(...args)
        }
      })
      await expect.poll(() => observed.evaluate(log => log.events), { timeout: 12000 }).toEqual([false])
      await expect
        .poll(() => observed.evaluate(log => log.messages.join('\n')))
        .toMatch(/后台连接中断 · 最后确认 14:32:\d{2}/)
      await expect(infoNow()).rejects.toThrow(/连接失败/)
      if (playing) {
        const atFailure = await area.getAttribute('data-at')
        await expect
          .poll(async () => ((await area.getAttribute('data-at')) ?? '') > atFailure!)
          .toBe(true)
        await expect(banner).toHaveCount(0)
        await expect(infoNow()).rejects.toThrow(/连接失败/)
      } else {
        await expect(banner).toContainText('后台连接中断 · 最后确认 14:32:08')
      }
    }
    const resume = async (subscriptions: number) => {
      await app.evaluate(() => Reflect.get(globalThis, 'restoreAfterHealthFailure')())
      await expect
        .poll(() => observed.evaluate(log => log.events), { timeout: 12000 })
        .toEqual([false, true])
      await expect(banner).toHaveCount(0, { timeout: 12000 })
      await expect.poll(infoNow).toMatchObject({
        instance: first.instance,
        database: first.database,
        trading: false,
        ai: false,
        subscriptions,
      })
    }
    await failHealth(false)
    await at(page, 'DEMO01', '14:32:08')
    await resume(0)
    await at(page, 'DEMO01', '14:32:08')
    await page.getByRole('button', { name: '播放演示', exact: true }).click()
    await expect(area).not.toHaveAttribute('data-at', '14:32:08')
    await failHealth(true)
    const before = await area.getAttribute('data-at')
    await resume(1)
    await observed.evaluate(log => log.close())
    await observed.dispose()
    expect(before).toMatch(/^14:32:\d{2}$/)
    await expect.poll(async () => ((await area.getAttribute('data-at')) ?? '') > before!).toBe(true)
    await page.getByRole('button', { name: '暂停演示', exact: true }).click()
    await expect.poll(async () => (await infoNow()).subscriptions).toBe(0)
  } finally {
    await close()
  }
})
