// Exercise actual file selection, search, both sides of the comparison and clearing.
// The two local files contain only TEST values. No rescheduling and no forced GC.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { expect } from '@playwright/test'
import { launch, demo } from '../e2e/fixture.ts'
import { resources } from './linux.mjs'

const [, , level, mode] = process.argv
assert.equal(process.argv.length, 4)
assert.ok(['trial', 'full'].includes(level) && ['next', 'paced'].includes(mode))
const jobs = level === 'full' ? 240 : 4
const every = level === 'full' ? 10 : 2
const step = mode === 'paced' ? 3000 : 0
const tmp = resolve('tmp')
await mkdir(tmp, { recursive: true })
const root = await mkdtemp(join(tmp, 'income-visible-'))
const log = value => console.log(JSON.stringify(value))
const clock = () => Math.round(performance.now())
const { app, page, close } = await launch(root)
try {
  const header =
    '证券代码,报告期,实际公告日,报表口径,利润单位,净利润,归属于母公司股东的净利润,少数股东损益,每股收益单位,基本每股收益,稀释每股收益'
  const files = []
  let bytes = 0
  for (const side of [0, 1]) {
    const rows = [header]
    for (let index = 0; index < 2000; index++) {
      const value = 1234000 + index - side * 178000
      rows.push(
        [
          String(300000 + index) + '.SZ',
          '20241231',
          '2025042' + (8 + side),
          '合并累计',
          '元',
          String(value + 266000) + (side ? '.01' : ''),
          value,
          266000,
          '元/股',
          side ? '0.81' : '0.91',
          side ? '0.80' : '0.90',
        ].join(','),
      )
    }
    const content = Buffer.from(rows.join('\n') + '\n')
    const path = join(root, 'TEST' + side + '.csv')
    await writeFile(path, content, { flag: 'wx', mode: 0o600 })
    bytes += content.length
    files.push(path)
  }
  assert.equal(bytes, 350376)
  await demo(page)
  const initial = await page.evaluate(() => window.guanchao.status())
  assert.equal(initial.location, 'local')
  assert.equal(initial.ai || initial.trading || initial.busy, false)
  await page.locator('#settings-data').click()
  await page.getByRole('radio', { name: '本机接入' }).click()
  await page.getByRole('radio', { name: '利润表' }).click()
  const result = page.getByRole('region', { name: '利润表核对结果' })
  const pair = page.getByRole('region', { name: '对照另一条利润表记录' })
  const cdp = await page.context().newCDPSession(page)
  const renderer = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.getOSProcessId(),
  )
  const started = clock()
  const button = name => page.getByRole('button', { name, exact: true })
  async function select(name, side) {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button(name).click()])
    const start = clock()
    await chooser.setFiles(files[side])
    return start
  }
  async function observe(kind, index) {
    const s = clock()
    const counters = resources(app)
    const [js, stats] = await Promise.all([
      cdp.send('Runtime.getHeapUsage'),
      readFile('/proc/' + renderer + '/smaps_rollup', 'utf8'),
    ])
    const rendererKiB = Number(stats.match(/^Pss:\s+(\d+) kB$/m)?.[1])
    assert.ok(rendererKiB > 0 && js.usedSize > 0)
    log({
      kind,
      index,
      at: s - started,
      cost: clock() - s,
      ...counters,
      rendererKiB,
      heapKiB: Math.round(js.usedSize / 1024),
    })
  }
  log({ kind: 'setup', jobs, every, step, bytes })
  await observe('before', 0)
  let previous
  for (let index = 1; index <= jobs; index++) {
    if (previous !== undefined && step) await pause(Math.max(0, previous + step - clock()))
    const start = clock()
    previous = start
    const target = [0, 999, 1499, 1999][(index - 1) % 4]
    const a = await select('选择利润表', 0)
    await expect(result).toContainText('有效记录 2,000 条')
    const first = clock() - a
    await result.getByLabel('证券代码').fill(String(300000 + target))
    const record = result.getByRole('listitem')
    await expect(record).toHaveCount(1)
    await expect(record).toContainText('CSV 第 ' + (target + 2) + ' 行')
    await record.getByRole('button', { name: '逐项对照' }).click()
    const b = await select('另选 B 文件', 1)
    await expect(pair).toContainText('另一文件 · 符合条件 1 条')
    const second = clock() - b
    await pair.getByLabel('选择 B 记录').selectOption(String(target + 2))
    const table = pair.getByRole('table')
    await expect(pair).toContainText('可比 5 项　不同 4 项　未算 0 项')
    await expect(table).toContainText('-177,999.99')
    await expect(table).toContainText('-0.1')
    await button('改看 A − B').click()
    await expect(table).toContainText('+178,000')
    await expect(table).toContainText('+177,999.99')
    const displayed = clock()
    if (index % every === 0) await observe('visible', index)
    const clear = clock()
    await button('清空结果').click()
    await expect(result).toHaveCount(0)
    await expect(pair).toHaveCount(0)
    const stop = clock()
    log({
      kind: 'pair',
      index,
      target,
      at: start - started,
      first,
      second,
      displayed: displayed - start,
      clear: stop - clear,
      observer: clear - displayed,
      total: stop - start,
    })
    if (index % every === 0) await observe('cleared', index)
  }
  const finished = clock()
  for (const seconds of level === 'full' ? [1, 5, 15, 30, 60] : [1, 3]) {
    await pause(Math.max(0, finished + seconds * 1000 - clock()))
    await observe('rest', seconds)
  }
  const last = await page.evaluate(() => window.guanchao.status())
  assert.equal(last.instance, initial.instance)
  assert.equal(last.database, initial.database)
  assert.equal(last.subscriptions, 0)
  assert.equal(last.ai || last.trading || last.busy, false)
  assert.equal(await page.evaluate(async () => (await window.guanchao.dailyEditions()).length), 0)
  await cdp.detach()
  log({
    kind: 'complete',
    jobs,
    rowsPerPair: 4000,
    visibleChecks: jobs,
    editions: 0,
    closedAt: finished - started,
  })
} finally {
  await close()
  await rm(root, { recursive: true, force: true })
}
