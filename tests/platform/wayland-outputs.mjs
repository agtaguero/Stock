// Run only via wayland-outputs.sh. Talk to the disposable compositor, never the host session.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { expect } from '@playwright/test'
import { at, demo, launch } from '../e2e/fixture.ts'

const { HOME, SWAYSOCK, DISPLAY, WAYLAND_DISPLAY, XDG_RUNTIME_DIR } = process.env
assert.ok(HOME && XDG_RUNTIME_DIR === join(HOME, 'runtime'))
assert.ok(!DISPLAY && WAYLAND_DISPLAY && existsSync(join(HOME, '.stock-virtual-display')))
assert.ok(SWAYSOCK?.startsWith(XDG_RUNTIME_DIR + '/sway-ipc.'))
const timeout = 12000
const sway = (...args) =>
  JSON.parse(execFileSync('swaymsg', ['-s', SWAYSOCK, '-r', ...args], { encoding: 'utf-8', timeout }))
function command(cmd) {
  const result = sway(cmd)
  assert.ok(result.length && result.every(r => r.success), 'failed compositor command: ' + cmd)
}
function views() {
  const list = []
  function visit(node, output) {
    if (node.type === 'output') output = node.name
    if (node.app_id) list.push({ id: node.id, output, rect: node.rect, visible: node.visible })
    for (const child of [...node.nodes, ...node.floating_nodes]) visit(child, output)
  }
  visit(sway('-t', 'get_tree'))
  return list
}
const view = id => views().find(v => v.id === id)
const focus = id => command('[con_id=' + id + '] focus')
const active = () =>
  sway('-t', 'get_outputs')
    .filter(o => o.active)
    .map(o => [o.name, o.scale, o.rect.width, o.rect.height])
    .sort()
const testRecall = process.env.GUANCHAO_TEST_RECALL
const closeMode = process.env.GUANCHAO_TEST_CLOSE_OUTPUT
const modes = ['跟随主窗', '锁定证券', '锁定时间']
if (closeMode) assert.ok(testRecall && modes.includes(closeMode))
const cases = closeMode ? [closeMode] : modes

function removeSecondary() {
  if (!closeMode) return command('output X11-2 disable')
  // Only this subprocess sees the Xvfb coordinates. Electron stays on native Wayland.
  const { STOCK_XVFB_DISPLAY: display, STOCK_XVFB_AUTH: auth, STOCK_XVFB_SECOND: id } = process.env
  assert.ok(display && auth && id && /^0x[a-f0-9]+$/i.test(id))
  execFileSync('xdotool', ['windowactivate', '--sync', id, 'key', 'alt+F4'], {
    timeout: 5000,
    env: { PATH: process.env.PATH, DISPLAY: display, XAUTHORITY: auth },
  })
}

const [sourceScale, targetScale] = (testRecall || '200-100').split('-').map(n => Number(n) / 100)
const outputs = [
  ['X11-1', targetScale, 1800, 1200],
  ['X11-2', 2, 1600, 1050],
]
assert.deepEqual(active(), outputs)
assert.ok(sway('-t', 'get_seats').some(s => s.name === 'seat0' && s.capabilities & 1))

// Check both chart surfaces against the drawing scale actually granted to this window.
async function ratio(win) {
  return win.evaluate(() => {
    const canvases = [...document.querySelectorAll('.financial-chart canvas')]
    const scale = window.devicePixelRatio
    return canvases.length === 2 &&
      canvases.every(c => {
        const { width, height } = c.getBoundingClientRect()
        return (
          width > 0 &&
          height > 0 &&
          Math.abs(c.width - width * scale) <= 1 &&
          Math.abs(c.height - height * scale) <= 1
        )
      })
      ? scale
      : 0
  })
}

// A pointer from Sway has to hit the expected DOM row after the output is gone.
async function clickRow(win, id) {
  const container = view(id)
  assert.ok(container.visible && container.output === 'X11-1')
  const { x, y, width, height } = container.rect
  assert.ok(x >= 0 && y >= 0 && x + width <= 1800 && y + height <= 1200)
  const box = await win.getByTestId('watch-DEMO04').boundingBox()
  assert.ok(box && box.width && box.height)
  const cx = Math.round(box.x + box.width / 2)
  const cy = Math.round(box.y + box.height / 2)
  await win.evaluate(() => {
    window.testClick = null
    window.addEventListener(
      'pointerdown',
      e => {
        window.testClick = [
          e.isTrusted,
          e.clientX,
          e.clientY,
          e.target.closest('[data-testid]')?.getAttribute('data-testid'),
        ]
      },
      { once: true },
    )
  })
  command('seat seat0 cursor set ' + (cx + x) + ' ' + (cy + y))
  command('seat seat0 cursor press button1')
  command('seat seat0 cursor release button1')
  await expect
    .poll(() => win.evaluate(() => window.testClick), { timeout })
    .toEqual([true, cx, cy, 'watch-DEMO04'])
}

const { app, page, close } = await launch(join(HOME, 'test'))
const screenCount = () => app.evaluate(({ screen }) => screen.getAllDisplays().length)
const open = async mode => {
  await page.locator('#multi-screen').click()
  await page.getByRole('radio', { name: mode }).click()
  const ready = app.waitForEvent('window')
  await page.getByRole('button', { name: /新开副窗/ }).click()
  const child = await ready
  await at(child, 'DEMO01', '14:32:08')
  await expect(child.locator('.window-status')).toContainText(mode)
  return child
}

const testReading = process.env.GUANCHAO_TEST_INSPECTOR_SCALE === '1'

// Exercise the original window without the manual replacement path. The
// compositor can retain its old scale on removal; record that independently.
async function reading({ child, id, move, scale, mode, symbol, clock, primary }) {
  focus(id)
  command('[con_id=' + id + '] resize set width 1220 px height 650 px')
  await expect.poll(() => child.evaluate(() => window.innerHeight), { timeout }).toBe(650)
  await child.keyboard.press('w')
  await child.getByRole('radio', { name: '盘口', exact: true }).click()
  const panel = child.locator('.info-scroll')
  await expect(panel).toBeVisible()
  await expect
    .poll(() => panel.evaluate(n => n.scrollHeight - n.clientHeight), { timeout })
    .toBeGreaterThan(160)
  const origin = await child.evaluate(() => performance.timeOrigin)
  const top = () => panel.evaluate(n => n.scrollTop)
  const offsets = []
  const seek = async pixels => {
    await panel.evaluate((n, y) => {
      n.scrollTop = y
    }, pixels)
    await expect.poll(top, { timeout }).toBe(pixels)
    await delay(150)
  }
  const verify = async (ratio, pixels) => {
    await scale(ratio)
    await delay(300)
    const offset = await top()
    offsets.push([ratio, offset])
    assert.ok(Math.abs(offset - pixels) < 1, mode + ' ' + JSON.stringify(offsets))
    await at(child, symbol, clock)
    assert.equal(await child.evaluate(() => performance.timeOrigin), origin)
  }
  await seek(105)
  move(1)
  await verify(1, 105)
  move(2)
  await verify(2, 105)
  await seek(150)
  command('output X11-2 scale 1.25')
  await verify(1.25, 150)
  command('output X11-2 scale 2')
  await verify(2, 150)
  await seek(0)
  move(1)
  await verify(1, 0)
  await seek(105)
  // Moving the window first prevents the stale-scale case.
  command('output X11-2 disable')
  await expect.poll(screenCount, { timeout }).toBe(1)
  await verify(1, 105)
  command('output X11-2 enable')
  await expect.poll(screenCount, { timeout }).toBe(2)
  move(2)
  await verify(2, 105)
  command('output X11-2 disable')
  await expect.poll(screenCount, { timeout }).toBe(1)
  await expect.poll(() => view(id)?.output, { timeout }).toBe('X11-1')
  focus(id)
  await delay(3000)
  const afterRemoval = await ratio(child)
  assert.ok(afterRemoval === 1 || afterRemoval === 2)
  await verify(afterRemoval, 105)
  // Reconnect and move across both outputs. No window replacement.
  command('output X11-2 enable')
  await expect.poll(screenCount, { timeout }).toBe(2)
  move(2)
  await verify(2, 105)
  move(1)
  await verify(1, 105)
  command('output X11-2 disable')
  await expect.poll(screenCount, { timeout }).toBe(1)
  await verify(1, 105)
  await expect(child.locator('.display-recovery')).toHaveCount(0)
  await expect(child.locator('.window-status')).toContainText(mode)
  await at(page, 'DEMO03', '10:32:59')
  await child.getByRole('button', { name: '关闭详情', exact: true }).click()
  await child.getByTestId('watch-DEMO04').scrollIntoViewIfNeeded()
  await delay(250)
  await clickRow(child, id)
  await at(child, 'DEMO04', clock)
  await child.keyboard.press('w')
  await child.getByRole('radio', { name: '盘口', exact: true }).click()
  await expect.poll(top, { timeout }).toBe(0)
  await child.close()
  await expect.poll(() => app.windows().length, { timeout }).toBe(1)
  focus(primary)
  await page.getByRole('button', { name: '回到现在', exact: true }).click()
  await page.getByTestId('watch-DEMO01').click()
  await at(page, 'DEMO01', '14:32:08')
  console.log(JSON.stringify({ name: 'inspector', mode, afterRemoval, offsets, pointer: 'DEMO04' }))
}

async function recall({ child, id, mode, symbol, clock, primary }) {
  const { x, y, width, height } = view(id).rect
  const clipped = x < 0 || y < 0 || x + width > 1800 || y + height > 1200
  const prior = await ratio(child)
  const status = await child.evaluate(() => window.guanchao.status())
  const denied = await child.evaluate(async () => {
    try {
      await window.guanchao.detachedWindows()
      return false
    } catch {
      return true
    }
  })
  assert.equal(denied, true)
  focus(primary)
  await page.locator('#multi-screen').click()
  const panel = page.getByRole('region', { name: '找回副窗' })
  await expect(panel).toContainText(symbol + ' · ' + clock + ' · ' + mode)
  const created = app.waitForEvent('window', { timeout })
  await panel.getByRole('button', { name: '找回副窗' }).click()
  const recovered = await created
  await at(recovered, symbol, clock)
  await expect(recovered.locator('.window-status')).toContainText(mode)
  await expect.poll(() => child.isClosed(), { timeout }).toBe(true)
  await expect.poll(() => ratio(recovered), { timeout }).toBe(targetScale)
  await expect.poll(() => views().length, { timeout }).toBe(2)
  await expect.poll(() => app.windows().length, { timeout }).toBe(2)
  assert.deepEqual(await page.evaluate(() => window.guanchao.detachedWindows()), [])
  const current = await recovered.evaluate(() => window.guanchao.status())
  assert.ok(
    status.instance === current.instance && !current.ai && !current.trading && !current.subscriptions,
  )
  const key = views().find(v => v.id !== primary).id
  focus(key)
  await clickRow(recovered, key)
  await at(recovered, 'DEMO04', clock)
  await at(page, 'DEMO03', '10:32:59')
  await recovered.close()
  focus(primary)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '回到现在', exact: true }).click()
  await page.getByTestId('watch-DEMO01').click()
  await at(page, 'DEMO01', '14:32:08')
  console.log(
    JSON.stringify({
      mode,
      symbol,
      clock,
      from: sourceScale,
      target: targetScale,
      clipped,
      x,
      y,
      prior,
      restored: targetScale,
      pointer: 'DEMO04',
    }),
  )
}

let retained = 0
let recovered = 0
try {
  await demo(page)
  if (testReading) {
    await page.keyboard.press('Control+,')
    await page.getByRole('radio', { name: '130%' }).click()
    await page.keyboard.press('Escape')
  }
  const primary = views()[0].id
  for (const mode of cases) {
    if (active().length === 1) {
      command('output X11-2 enable')
      if (testRecall) command('output X11-2 scale 2')
    }
    await expect.poll(active, { timeout }).toEqual(outputs)
    await expect.poll(screenCount, { timeout }).toBe(2)
    focus(primary)
    const child = await open(mode)
    const id = views().find(v => v.id !== primary).id
    const move = number => command('[con_id=' + id + '] move container to output X11-' + number)
    const scale = value => expect.poll(() => ratio(child), { timeout }).toBe(value)
    move(2)
    await scale(2)
    if (testRecall) {
      command('output X11-2 scale ' + sourceScale)
      await scale(sourceScale)
    } else {
      command('output X11-2 scale 1.25')
      await scale(1.25)
      command('output X11-2 scale 2')
      await scale(2)
      move(1)
      await scale(1)
      move(2)
      await scale(2)
    }
    focus(primary)
    await page.getByTestId('watch-DEMO03').click()
    await at(page, 'DEMO03', '14:32:08')
    await page.locator('#time-display').click()
    await page.getByLabel('回看时间').fill('10:32:59')
    await page.getByRole('button', { name: '开始回看' }).click()
    const symbol = mode === '锁定证券' ? 'DEMO01' : 'DEMO03'
    const clock = mode === '锁定时间' ? '14:32:08' : '10:32:59'
    await at(page, 'DEMO03', '10:32:59')
    await at(child, symbol, clock)
    if (testReading) {
      await reading({ child, id, move, scale, mode, symbol, clock, primary })
      continue
    }
    removeSecondary()
    await expect.poll(screenCount, { timeout }).toBe(1)
    await expect.poll(() => view(id)?.output, { timeout }).toBe('X11-1')
    assert.deepEqual(active(), [outputs[0]])
    assert.equal(await app.evaluate(({ screen }) => screen.getPrimaryDisplay().scaleFactor), targetScale)
    if (testRecall) {
      await recall({ child, id, mode, symbol, clock, primary })
      continue
    }
    const alreadyVisible = view(id).visible
    focus(id)
    await expect.poll(() => view(id)?.visible, { timeout }).toBe(true)
    await at(child, symbol, clock)
    await clickRow(child, id)
    await at(child, 'DEMO04', clock)
    await at(page, 'DEMO03', '10:32:59')
    const statuses = await Promise.all(
      [page, child].map(p => p.evaluate(() => window.guanchao.status())),
    )
    assert.equal(statuses[0].instance, statuses[1].instance)
    assert.ok(statuses.every(s => s.subscriptions === 0 && !s.ai && !s.trading))
    // Some compositors defer the preferred fractional scale update on output removal.
    // Keep that outcome separate from cursor accuracy and window recovery.
    // Give delayed display notifications three complete chart polling cycles.
    await delay(3000)
    const afterRemoval = await ratio(child)
    assert.ok(afterRemoval > 0, 'chart backing sizes do not match the window ratio')
    if (afterRemoval !== 1) {
      retained++
      const fit = child.getByRole('button', { name: '重新适配副窗' })
      await expect(fit).toBeVisible({ timeout })
      const created = app.waitForEvent('window', { timeout })
      await fit.click()
      const adapted = await created
      await at(adapted, 'DEMO04', clock)
      await expect(adapted.locator('.window-status')).toContainText(mode)
      await expect.poll(() => ratio(adapted), { timeout }).toBe(1)
      await expect.poll(() => child.isClosed(), { timeout }).toBe(true)
      await expect.poll(() => app.windows().length, { timeout }).toBe(2)
      await expect(adapted.locator('.display-recovery')).toHaveCount(0)
      await at(page, 'DEMO03', '10:32:59')
      const adaptedHealth = await adapted.evaluate(() => window.guanchao.status())
      assert.equal(statuses[0].instance, adaptedHealth.instance)
      await expect.poll(() => views().length, { timeout }).toBe(2)
      const adaptedId = views().find(v => v.id !== primary).id
      focus(adaptedId)
      await clickRow(adapted, adaptedId)
      await adapted.close()
      recovered++
    } else {
      await expect(child.locator('.display-recovery')).toHaveCount(0)
      await child.close()
    }
    focus(primary)
    await page.getByRole('button', { name: '回到现在', exact: true }).click()
    await page.getByTestId('watch-DEMO01').click()
    await at(page, 'DEMO01', '14:32:08')
    const reopened = await open(mode)
    await expect.poll(() => ratio(reopened), { timeout }).toBe(1)
    await reopened.close()
    await expect.poll(() => app.windows().length, { timeout }).toBe(1)
    console.log(
      JSON.stringify({
        mode,
        alreadyVisible,
        symbol,
        clock,
        afterRemoval,
        fitted: afterRemoval !== 1 ? 1 : null,
        reopened: 1,
        pointer: 'DEMO04',
      }),
    )
  }
} finally {
  await close()
}
if (testRecall) console.log(JSON.stringify({ name: 'recall-complete', modes: cases.length }))
else if (testReading) console.log(JSON.stringify({ name: 'inspector-complete', modes: 3 }))
else console.log(JSON.stringify({ name: 'outputs', modes: 3, retained, recovered }))
if (retained) process.exitCode = 2
