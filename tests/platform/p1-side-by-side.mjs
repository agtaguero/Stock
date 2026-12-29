// Exercise only known test packages. Both processes get the same empty XDG home,
// with no GUANCHAO_HOME override, login session, service credentials or live data.
import { _electron as electron, expect } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readdir, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const inputs = process.argv.slice(2)
const installed = inputs[2] === '--installed'
if (inputs.length !== (installed ? 3 : 2)) {
  throw new Error('Provide the P0 and P1 .deb files, in that order, optionally followed by --installed.')
}
const temp = await mkdtemp(join(tmpdir(), 'stock-coexist-'))
const profile = join(temp, 'config')
const env = {
  HOME: temp,
  XDG_CONFIG_HOME: profile,
  XDG_DATA_HOME: join(temp, 'data'),
  XDG_CACHE_HOME: join(temp, 'cache'),
  LANG: 'C.UTF-8',
  TZ: 'Asia/Shanghai',
}
for (const name of ['PATH', 'DISPLAY', 'XAUTHORITY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR']) {
  if (process.env[name]) env[name] = process.env[name]
}

async function unpack(index, name) {
  const source = resolve(inputs[index])
  const destination = join(temp, 'install-' + index)
  const dpkg = (...args) => execFileSync('dpkg-deb', args, { encoding: 'utf8', timeout: 60000 }).trim()
  expect(dpkg('-f', source, 'Package')).toBe(name)
  dpkg('-x', source, destination)
  const entries = await readdir(destination, { recursive: true, withFileTypes: true })
  const files = entries
    .filter(row => !row.isDirectory())
    .map(row => relative(destination, join(row.parentPath, row.name)))
  expect(files).toContain('usr/bin/' + name)
  expect(files).toContain('usr/share/applications/' + name + '.desktop')
  const root = join('/opt', name)
  const extracted = join(destination, root)
  if (installed) {
    const version = execFileSync('dpkg-query', ['-W', '-f=${Version}', name], { encoding: 'utf8' })
    expect(version).toBe(dpkg('-f', source, 'Version'))
    for (const path of [name, 'resources/app.asar', 'resources/backend/stock-server']) {
      execFileSync('cmp', ['-s', join(root, path), join(extracted, path)], { timeout: 30000 })
    }
  }
  return { files, binary: join(installed ? root : extracted, name) }
}

async function launch(binary) {
  const app = await electron.launch({
    executablePath: binary,
    env,
    chromiumSandbox: process.env.GUANCHAO_TEST_CONTAINER !== '1',
    args: ['--disable-gpu', '--lang=zh-CN', '--disable-background-networking'],
  })
  try {
    const page = await app.firstWindow({ timeout: 25000 })
    await page.getByRole('button', { name: '体验演示' }).click({ timeout: 20000 })
    await expect(page.locator('.desktop')).toHaveAttribute('data-symbol', 'DEMO01')
    const status = () => page.evaluate(() => window.guanchao.status())
    return { app, page, status, initial: await status() }
  } catch (e) {
    await app.close()
    throw e
  }
}

function version(root) {
  const db = new DatabaseSync(join(root, 'database/stock.sqlite3'), { readOnly: true })
  try {
    return db.prepare('PRAGMA user_version').get().user_version
  } finally {
    db.close()
  }
}
try {
  await mkdir(profile)
  const legacy = await unpack(0, 'guanchao-stock')
  const pilot = await unpack(1, 'guanchao-stock-p1')
  const files = new Set(legacy.files)
  const overlap = pilot.files.filter(file => files.has(file))
  expect(overlap).toEqual([])
  const p0 = await launch(legacy.binary)
  const base = join(profile, 'GuanchaoStock', 'local')
  const extra = join(profile, 'GuanchaoStock-P1', 'local')
  try {
    expect(p0.initial.localPath).toBe(base)
    const p1 = await launch(pilot.binary)
    try {
      expect(p1.initial.localPath).toBe(extra)
      expect(p1.initial.database).not.toBe(p0.initial.database)
      expect(p1.initial.instance).not.toBe(p0.initial.instance)
      const before = await p1.page.evaluate(() => window.guanchao.research())
      const state = await p1.page.evaluate(cmd => window.guanchao.researchCommand(cmd), {
        action: 'start',
        operation: randomUUID(),
        revision: before.plan.revision,
        location: 'local',
        database: before.database,
        options: {
          recipient: 'fixture',
          minutes: 5,
          scenario: 'normal',
          budgetFen: 0,
          permissions: {
            research: true,
            send: false,
            pay: false,
            background: false,
            trade: false,
            writeTools: false,
            search: false,
          },
        },
      })
      expect(state.plan.phase).toBe('running')
      await p0.page.getByTestId('watch-DEMO03').click()
      await expect(p0.page.locator('.desktop')).toHaveAttribute('data-symbol', 'DEMO03')
      await expect
        .poll(() => p1.page.evaluate(async () => (await window.guanchao.research()).plan.phase), {
          timeout: 20000,
        })
        .toBe('completed')
      await expect(p1.page.locator('.desktop')).toHaveAttribute('data-symbol', 'DEMO01')
      const result = await p1.page.evaluate(() => window.guanchao.research())
      expect(result.plan.jobs.filter(j => j.report)).toHaveLength(2)
      expect(result.requests + result.expenseFen).toBe(0)
    } finally {
      await p1.app.close()
    }
    expect((await p0.status()).instance).toBe(p0.initial.instance)
    await expect(p0.page.locator('.desktop')).toHaveAttribute('data-symbol', 'DEMO03')
  } finally {
    await p0.app.close()
  }
  expect(version(base)).toBe(2)
  expect(version(extra)).toBe(4)
  console.log(
    JSON.stringify({
      installed,
      p0_files: legacy.files.length,
      p1_files: pilot.files.length,
      shared_files: overlap.length,
      p0_schema: version(base),
      p1_schema: version(extra),
      p1_reports: 2,
      p0_uninterrupted: true,
    }),
  )
} finally {
  await rm(temp, { recursive: true, force: true })
}
