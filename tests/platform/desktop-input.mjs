// Run via desktop-input.sh or orca-speech.sh only. X11 receives OS events on its private Xvfb.
import { _electron as electron, expect } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { at, demo, moment } from '../e2e/fixture.ts'

const mode = process.argv[2]
const speech = process.argv[3] === 'orca'
if (speech) assert.equal(mode, 'x11')
const home = process.env.HOME
assert.ok(['wayland', 'xwayland', 'x11'].includes(mode))
assert.ok(home && process.env.XDG_RUNTIME_DIR === join(home, 'run'))
assert.ok(process.env.DBUS_SESSION_BUS_ADDRESS && existsSync(join(home, '.stock-virtual-display')))
assert.equal(!!process.env.DISPLAY, mode !== 'wayland')
assert.equal(!!process.env.WAYLAND_DISPLAY, mode === 'wayland')
const log = name => console.log(JSON.stringify({ mode, name, ok: true }))
const execute = (file, ...args) => execFileSync(file, args, { encoding: 'utf-8', timeout: 12000 }).trim()
const x = (...args) => execute('xdotool', ...args)
const key = (...k) => x('key', '--clearmodifiers', ...k)

// Allow the separate screen reader process to consume focus and browse events.
// Each spoken value is asserted from Orca output after that process has flushed.
async function readDetails(page, count) {
  await page.waitForTimeout(2100)
  for (const control of [
    page.locator('[aria-label="月亮时间轴"]'),
    page.getByTestId('watch-DEMO01'),
    page.getByRole('button', { name: '收起详情' }),
  ]) {
    await control.focus()
    await expect(control).toBeFocused()
    await page.waitForTimeout(1850)
  }
  x('key', '--clearmodifiers', '--delay', '810', ...Array(count).fill('Down'))
  await page.waitForTimeout(1750)
}

for (const flag of ['IsEnabled', 'ScreenReaderEnabled']) {
  execute(
    'dbus-send',
    '--session',
    '--print-reply',
    '--type=method_call',
    '--dest=org.a11y.Bus',
    '/org/a11y/bus',
    'org.freedesktop.DBus.Properties.Set',
    'string:org.a11y.Status',
    'string:' + flag,
    'variant:boolean:true',
  )
}
const app = await electron.launch({
  executablePath: process.env.GUANCHAO_APP,
  args: [
    '--ozone-platform=' + (mode === 'wayland' ? 'wayland' : 'x11'),
    '--disable-gpu',
    '--lang=zh-CN',
    '--force-renderer-accessibility',
    '--disable-background-networking',
    '--gtk-version=3',
  ],
  env: { ...process.env, GUANCHAO_HOME: join(home, mode) },
  chromiumSandbox: process.env.GUANCHAO_TEST_CONTAINER !== '1',
  timeout: 32000,
})
try {
  await app.evaluate(({ app }) => app.setAccessibilitySupportEnabled(true))
  const page = await app.firstWindow()
  page.setDefaultTimeout(12000)
  await expect
    .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()))
    .toBe(true)
  await demo(page)
  await expect(page.getByTestId('headline')).toHaveAttribute('aria-label', /澄远动力.*35\.58/)
  if (mode !== 'wayland') {
    const xid = x('search', '--onlyvisible', '--class', '^guanchao-stock-p1$').split('\n')[0]
    assert.ok(xid)
    assert.equal(Number(x('getwindowpid', xid)), app.process().pid)
    if (mode === 'x11') x('windowactivate', '--sync', xid)
  }
  if (speech) key('Control_L')
  await page.keyboard.press('w')
  await expect(page.getByTestId('why-panel')).toBeVisible()
  await moment(page, '10:32:59')
  await at(page, 'DEMO01', '10:32:59')
  await expect(page.getByTestId('why-panel')).toContainText('5,598')
  const tree = JSON.parse(
    execute('/usr/bin/python3', 'tests/platform/read_atspi.py', String(app.process().pid)),
  )
  assert.deepEqual(tree, { quote: true, volume: true })
  log('atspi-time')
  if (speech) {
    await readDetails(page, 5)
    // Leave the reader's virtual cursor on a focusable element before advancing.
    key('Tab')
    await expect(page.getByTestId('why-panel').locator('button:focus')).toHaveCount(1)
    await page.waitForTimeout(1300)
  }
  await page.keyboard.press('Alt+ArrowRight')
  await at(page, 'DEMO01', '10:33:00')
  await expect(page.getByTestId('why-panel')).toContainText('5,642')
  if (speech) await readDetails(page, 8)
  await page.getByRole('button', { name: '回到现在', exact: true }).click()
  await at(page, 'DEMO01', '14:32:08')
  log('replay')
  if (speech && process.argv[4] === '--research') {
    const { researchControls } = await import('./p1-speech.mjs')
    await researchControls(page, key)
    log('research-controls')
  }
  if (mode === 'x11' && !speech) {
    // Start from a different stock so a premature or ignored Enter cannot pass.
    await page.getByTestId('watch-DEMO03').click()
    await at(page, 'DEMO03', '14:32:08')
    key('ctrl+k')
    const box = page.getByRole('combobox')
    await expect(box).toBeFocused()
    await app.evaluate(({ clipboard }) => clipboard.writeText('白杉光学'))
    assert.equal(execute('xclip', '-selection', 'clipboard', '-o'), '白杉光学')
    key('ctrl+v')
    await expect(box).toHaveValue('白杉光学')
    await expect(page.locator('#search-row-0')).toContainText('DEMO03')
    log('native-shortcut-clipboard')
    key('ctrl+a', 'BackSpace')
    await expect(box).toHaveValue('')
    await box.evaluate(input => {
      window.compositions = []
      for (const k of ['compositionstart', 'compositionend']) {
        input.addEventListener(k, () => window.compositions.push(k))
      }
    })
    // The session already selected libpinyin. Re-selecting the active engine
    // can return a nonzero status even when the current engine is correct.
    assert.equal(execute('ibus', 'engine'), 'libpinyin')
    x('type', '--delay', '140', 'dongli')
    await expect
      .poll(() => page.evaluate(() => window.compositions.includes('compositionstart')))
      .toBe(true)
    await at(page, 'DEMO03', '14:32:08')
    key('space')
    await expect(box).toHaveValue('动力')
    await expect.poll(() => page.evaluate(() => window.compositions.at(-1))).toBe('compositionend')
    await expect(page.locator('#search-row-0')).toContainText('DEMO01')
    await at(page, 'DEMO03', '14:32:08')
    key('Return')
    await at(page, 'DEMO01', '14:32:08')
    await expect(box).not.toBeVisible()
    log('ime-commit')
  }
} finally {
  await app.close()
}
log('closed')
