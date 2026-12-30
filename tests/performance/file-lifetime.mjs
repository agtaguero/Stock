// Separate diagnostic only. Never attach to an existing desktop or use real input.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { expect } from '@playwright/test'
import { launch, demo, at } from '../e2e/fixture.ts'
import { resources } from './linux.mjs'
import { readMemory } from './process-tail.mjs'
import { inlineFixture, observePickers } from './picker-probe.mjs'

const [level, method] = process.argv.slice(2)
assert.equal(process.argv.length, 4)
assert.ok(process.platform === 'linux' && process.env.GUANCHAO_TEST_CONTAINER === '1')
assert.ok(process.env.GUANCHAO_APP && ['full', 'trial', 'probe'].includes(level))
const probe = level === 'probe'
assert.ok((probe ? ['buffer', 'inline', 'held'] : ['buffer', 'path']).includes(method))
const full = level === 'full',
  pairs = probe ? 12 : full ? 96 : 4,
  step = full ? 12 : 2
const tmp = resolve('tmp')
await mkdir(tmp, { recursive: true })
const dir = await mkdtemp(join(tmp, 'test-file-lifetime-'))
const now = () => Math.round(performance.now() * 1000)
const log = entry => console.log(JSON.stringify(entry))

async function fixtures() {
  // Same generated rows, name and one-cent discrepancy as the mixed endurance exercise.
  const rows = [
    'exchange,code,trade_date,open,high,low,close,pre_close,volume_shares,amount_yuan,adjustment',
  ]
  for (let i = 0; i < 5000; i++) {
    for (const date of ['20251225', '20251226', '20251229', '20251230']) {
      rows.push(['SZ', 300000 + i, date, 11, 13, 10, 12, 11, 360, 4200, 'raw'].join(','))
    }
  }
  const original = rows.join('\n') + '\n'
  const files = []
  for (const side of ['A', 'B']) {
    const source = Buffer.from(
      side === 'A' ? original : original.replaceAll(',10,12,11,360,', ',10,12.01,11,360,'),
    )
    assert.equal(source.length, side === 'A' ? 940092 : 1000092)
    await mkdir(join(dir, side))
    const name = 'fixture.csv'
    const path = join(dir, side, name)
    await writeFile(path, source, { flag: 'wx', mode: 0o600 })
    const buffer = await readFile(path)
    assert.ok(buffer.equals(source))
    files.push({ path, side, buffer: { name, mimeType: 'text/csv', buffer } })
  }
  return files
}

async function run() {
  const files = await fixtures()
  const { app, page, close } = await launch(dir)
  try {
    await demo(page)
    const initial = await page.evaluate(() => window.guanchao.status())
    assert.equal(initial.location, 'local')
    const cdp = await page.context().newCDPSession(page)
    const renderer = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].webContents.getOSProcessId(),
    )
    const treeRoot = app.process().pid
    const usage = async pid => readMemory(await readFile('/proc/' + pid + '/smaps_rollup', 'utf8'))
    const button = name => page.getByRole('button', { name, exact: true })
    const result = page.getByRole('region', { name: '整表核对结果' })
    const dialog = page.getByRole('dialog')
    async function one(choose) {
      const start = now()
      await page.locator('#settings-data').click()
      await page.getByRole('radio', { name: '本机接入' }).click()
      await page.getByRole('radio', { name: '整表核对' }).click()
      await expect(result).toHaveCount(0)
      await expect(button('核对两份文件')).toBeDisabled()
      for (const file of files) {
        const input = page.getByLabel('选择日线文件 ' + file.side, { exact: true })
        if (choose) await choose(input, file)
        else await input.setInputFiles(file[method])
        assert.equal(await input.evaluate(n => n.value), '')
      }
      await button('核对两份文件').click()
      await expect(result).toContainText('20,000 条待核')
      await result.getByRole('button', { name: '末页' }).click()
      await expect(result).toContainText('304999.SZ')
      await expect(result).toContainText('12.01 元')
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await at(page, 'DEMO01', '14:32:08')
      return now() - start
    }
    const check = async () => {
      assert.equal(app.windows().length, 1)
      const s = await page.evaluate(() => window.guanchao.status())
      assert.equal(s.location, 'local')
      assert.equal(s.database, initial.database)
      assert.equal(s.instance, initial.instance)
      assert.equal(s.ai || s.busy || s.trading, false)
      assert.equal(s.subscriptions, 0)
      assert.equal(await page.evaluate(async () => (await window.guanchao.dailyEditions()).length), 0)
    }
    await check()
    if (probe) {
      // Identical warmup in every arm. Observe only the next twelve repetitions.
      await one((input, file) => inlineFixture(input, file.buffer.buffer.toString('utf8')))
      const probeSession = await observePickers(page, cdp, method, log)
      await probeSession.run(() => one(probeSession.choose), check)
      await cdp.detach()
      return
    }
    await one()
    await check()
    log({
      kind: 'setup',
      level,
      method,
      pairs,
      step,
      warmup: 1,
      rows: 40000,
      bytes: files.map(f => f.buffer.buffer.length),
    })
    const start = now()
    async function sample(kind, index, pair_us = [], collect = false) {
      let request_us = 0
      if (collect) {
        const since = now()
        await cdp.send('HeapProfiler.collectGarbage')
        request_us = now() - since
      }
      const [heap, dom, main, window] = await Promise.all([
        cdp.send('Runtime.getHeapUsage'),
        cdp.send('Memory.getDOMCounters'),
        usage(treeRoot),
        usage(renderer),
      ])
      const counts = resources(app)
      assert.equal(counts.processes, 7)
      log({
        kind,
        index,
        elapsed_us: now() - start,
        pair_us,
        request_us,
        ...counts,
        main,
        window,
        heapKiB: Math.round(heap.usedSize / 1024),
        allocatedKiB: Math.round(heap.totalSize / 1024),
        backingKiB: Math.round(heap.backingStorageSize / 1024),
        documents: dom.documents,
        nodes: dom.nodes,
        listeners: dom.jsEventListeners,
      })
    }
    await sample('base', 0, [], true)
    for (let index = step; index <= pairs; index += step) {
      const times = []
      for (let j = 0; j < step; j++) times.push(await one())
      await check()
      await sample('batch', index, times)
    }
    await delay(full ? 30000 : 1000)
    await sample('idle', pairs)
    await sample('collected', pairs, [], true)
    await delay(full ? 5000 : 1000)
    await sample('settled', pairs)
    await check()
    await cdp.detach()
  } finally {
    await close()
  }
}
try {
  await run()
  log({ kind: 'closed', pairs, editions: 0 })
} finally {
  await rm(dir, { recursive: true, force: true })
}
