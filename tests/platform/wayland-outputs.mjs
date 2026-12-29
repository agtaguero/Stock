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
const outputs = [
  ['X11-1', 1, 1800, 1200],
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

let retained = 0
let recovered = 0
try {
  await demo(page)
  const primary = views()[0].id
  for (const mode of ['跟随主窗', '锁定证券', '锁定时间']) {
    if (active().length === 1) command('output X11-2 enable')
    await expect.poll(active, { timeout }).toEqual(outputs)
    await expect.poll(screenCount, { timeout }).toBe(2)
    focus(primary)
    const child = await open(mode)
    const id = views().find(v => v.id !== primary).id
    const move = number => command('[con_id=' + id + '] move container to output X11-' + number)
    const scale = value => expect.poll(() => ratio(child), { timeout }).toBe(value)
    move(2)
    await scale(2)
    command('output X11-2 scale 1.25')
    await scale(1.25)
    command('output X11-2 scale 2')
    await scale(2)
    move(1)
    await scale(1)
    move(2)
    await scale(2)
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
    command('output X11-2 disable')
    await expect.poll(screenCount, { timeout }).toBe(1)
    await expect.poll(() => view(id)?.output, { timeout }).toBe('X11-1')
    assert.deepEqual(active(), [outputs[0]])
    assert.equal(await app.evaluate(({ screen }) => screen.getPrimaryDisplay().scaleFactor), 1)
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
console.log(JSON.stringify({ name: 'outputs', modes: 3, retained, recovered }))
if (retained) process.exitCode = 2
