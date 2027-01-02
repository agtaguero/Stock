import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test'
import { resolve, join } from 'node:path'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

// Keep these cross-feature checks even when only one desktop suite changed.
export const smoke = { tag: '@ci-core' }

export async function launch(parent: string, ca?: string) {
  // Home and all app state are private to this run. No brokerage/model credentials inherited.
  const home = join(parent, 'new')
  const sentinel = join(parent, 'StockRadar', 'marker')
  await mkdir(join(parent, 'StockRadar'), { recursive: true })
  try {
    await writeFile(sentinel, 'fixture-only', { flag: 'wx' })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
  }
  const env: Record<string, string> = {
    GUANCHAO_HOME: home,
    LANG: 'C.UTF-8',
    LC_ALL: 'C.UTF-8',
    TZ: 'Asia/Shanghai',
  }
  for (const key of [
    'PATH',
    'HOME',
    'DISPLAY',
    'XAUTHORITY',
    'XDG_RUNTIME_DIR',
    'DBUS_SESSION_BUS_ADDRESS',
    'WAYLAND_DISPLAY',
    'LD_LIBRARY_PATH',
    'TMPDIR',
    'NODE_EXTRA_CA_CERTS',
    'SYSTEMROOT',
    'USERPROFILE',
  ]) {
    if (process.env[key]) env[key] = process.env[key]!
  }
  if (ca) env.NODE_EXTRA_CA_CERTS = ca
  const binary = process.env.GUANCHAO_APP
  const args = ['--disable-gpu', '--lang=zh-CN', '--disable-background-networking']
  // Playwright disables the Linux sandbox unless this option is explicit.
  const chromiumSandbox = process.env.GUANCHAO_TEST_CONTAINER !== '1'
  if (process.platform === 'linux' && env.WAYLAND_DISPLAY && !env.DISPLAY) {
    args.push('--ozone-platform=wayland')
  }
  if (!binary) args.push(resolve('.'))
  const app = await electron.launch({
    executablePath: binary,
    args,
    env,
    chromiumSandbox,
    timeout: 30000,
  })
  const errors: string[] = []
  app.on('window', page => {
    page.on('pageerror', error => errors.push(error.message))
    page.on('crash', () => errors.push('renderer crashed'))
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(12_000)
  await page.waitForLoadState('domcontentloaded')
  const close = async () => {
    // Native Node also loads this fixture for installed checks, without the Playwright loader.
    if (process.env.STOCK_CI_E2E) {
      try {
        const { rememberLayout } = await import('../platform/ci-reporter')
        await rememberLayout(page, test.info())
      } catch {
        console.warn('未能采集脱敏布局，继续关闭应用并检查测试环境。')
      }
    }
    await app.close()
    expect(await readFile(sentinel, 'utf8')).toBe('fixture-only')
    expect(errors).toEqual([])
  }
  return { app, page, close, home }
}

export async function demo(page: Page) {
  await page.getByRole('button', { name: '体验演示' }).click()
  await at(page, 'DEMO01', '14:32:08')
}
export async function at(page: Page, symbol: string, time: string) {
  await expect(page.getByTestId('headline')).toHaveAttribute('aria-label', new RegExp(time))
  await expect(page.locator('.desktop')).toHaveAttribute('data-symbol', symbol)
  await expect(page.locator('.desktop')).toHaveAttribute('data-at', time)
}
export async function moment(page: Page, time: string) {
  await page.locator('#time-display').click()
  await page.getByRole('dialog').getByRole('button', { name: time, exact: true }).click()
}
export async function screen(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready)
  await page.evaluate(async () => {
    await Promise.all(
      document
        .getAnimations()
        .filter(a => a.effect?.getTiming().iterations !== Infinity)
        .map(a => a.finished.catch(() => {})),
    )
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
  })
  if (process.env.GUANCHAO_SHOTS) {
    await mkdir(process.env.GUANCHAO_SHOTS, { recursive: true })
    await page.screenshot({ path: join(process.env.GUANCHAO_SHOTS, name + '.png') })
  }
}
// Keep the old JS layout until release, even if an unrelated render reads
// innerWidth. Electron still resizes the real viewport and CSS sees it immediately.
export async function holdResize(app: ElectronApplication, page: Page) {
  const win = await app.browserWindow(page)
  const hold = await page.evaluateHandle(() => {
    const descriptor = Object.getOwnPropertyDescriptor(window, 'innerWidth')
    const pause = (event: Event) => event.stopImmediatePropagation()
    Object.defineProperty(window, 'innerWidth', { value: window.innerWidth, configurable: true })
    window.addEventListener('resize', pause, true)
    return () => {
      if (descriptor) Object.defineProperty(window, 'innerWidth', descriptor)
      else Reflect.deleteProperty(window, 'innerWidth')
      window.removeEventListener('resize', pause, true)
      window.dispatchEvent(new Event('resize'))
    }
  })
  return {
    async resize(width: number, height: number) {
      await win.evaluate((window, [w, h]) => window.setContentSize(w, h), [width, height])
      await expect.poll(() => page.evaluate(() => document.documentElement.clientWidth)).toBe(width)
    },
    async release() {
      await hold.evaluate(release => release())
      await hold.dispose()
      await win.dispose()
    },
  }
}

export async function resize(app: ElectronApplication, page: Page, width: number, height: number) {
  const handle = await app.browserWindow(page)
  await handle.evaluate((win, [w, h]) => win.setContentSize(w, h), [width, height])
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
  await handle.dispose()
}
