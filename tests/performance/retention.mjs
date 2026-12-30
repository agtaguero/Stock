// Diagnostic only. Never request a collection from a user window or the normal performance suite.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { launch, demo } from '../e2e/fixture.ts'
import { resources } from './linux.mjs'
import { installStatements } from './statement-work.mjs'

const [, , level, condition] = process.argv
assert.equal(process.argv.length, 4)
assert.ok(level === 'trial' || level === 'full')
assert.ok(condition === 'observe' || condition === 'collect')
const full = level === 'full'
const jobs = full ? 1200 : 40
const every = full ? 300 : 20
const step = 20
const dir = resolve('tmp')
await mkdir(dir, { recursive: true })
const root = await mkdtemp(join(dir, 'statement-retained-'))
const log = row => console.log(JSON.stringify(row))
const now = () => Math.round(performance.now() * 1000)
const { app, page, close } = await launch(root)
try {
  await demo(page)
  const initial = await page.evaluate(() => window.guanchao.status())
  assert.equal(initial.location, 'local')
  assert.equal(initial.ai || initial.trading || initial.busy, false)
  const cdp = await page.context().newCDPSession(page)
  const renderer = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.getOSProcessId(),
  )
  const setup = await page.evaluate(installStatements, true)
  assert.deepEqual(setup, { version: 0, rows: 4000, fields: 5, bytes: 350376 })
  log({ kind: 'setup', jobs, every, step, condition, ...setup })
  const start = now()
  async function sample(kind, index, extra = {}) {
    const counts = resources(app)
    const [heap, smaps, dom] = await Promise.all([
      cdp.send('Runtime.getHeapUsage'),
      readFile('/proc/' + renderer + '/smaps_rollup', 'utf8'),
      cdp.send('Memory.getDOMCounters'),
    ])
    const rendererKiB = Number(smaps.match(/^Pss:\s+(\d+) kB$/m)?.[1])
    assert.ok(rendererKiB > 0 && heap.usedSize > 0 && counts.pssKiB >= rendererKiB)
    log({
      kind,
      index,
      elapsed_us: now() - start,
      ...counts,
      rendererKiB,
      heapKiB: Math.round(heap.usedSize / 1024),
      allocatedKiB: Math.round(heap.totalSize / 1024),
      backingKiB: Math.round(heap.backingStorageSize / 1024),
      documents: dom.documents,
      nodes: dom.nodes,
      listeners: dom.jsEventListeners,
      ...extra,
    })
  }
  async function request(collect) {
    const before = now()
    await cdp.send(collect ? 'HeapProfiler.collectGarbage' : 'Runtime.getHeapUsage')
    return { collect, request_us: now() - before }
  }
  // Both conditions receive the same initial and final checks.
  await sample('base', 0, await request(true))
  for (let index = step; index <= jobs; index += step) {
    const times = await page.evaluate(async n => {
      const list = []
      for (let i = 0; i < n; i++) {
        const begin = performance.now()
        const result = await window.verifyStatementPair()
        if (result !== 'string') throw Error('unexpected transport')
        list.push(Math.round((performance.now() - begin) * 1000))
      }
      return list
    }, step)
    assert.equal(times.length, step)
    await sample('read', index, { times })
    if (index % every) continue
    await delay(full ? 5000 : 250)
    await sample('paused', index)
    await sample('action', index, await request(condition === 'collect'))
    // Equal passive wait after the respective command and its readout.
    await delay(full ? 10000 : 250)
    await sample('settled', index)
  }
  await delay(full ? 45000 : 500)
  await sample('idle', jobs)
  await sample('final', jobs, await request(true))
  await delay(full ? 1000 : 250)
  await sample('post', jobs)
  const end = await page.evaluate(() => window.guanchao.status())
  assert.equal(end.instance, initial.instance)
  assert.equal(end.database, initial.database)
  assert.equal(end.subscriptions, 0)
  assert.equal(end.ai || end.trading || end.busy, false)
  assert.equal(await page.evaluate(async () => (await window.guanchao.dailyEditions()).length), 0)
  await cdp.detach()
  log({
    kind: 'complete',
    jobs,
    checkedRows: jobs * setup.rows,
    checkedFields: jobs * setup.rows * setup.fields,
    editions: 0,
  })
} finally {
  await close()
  await rm(root, { recursive: true, force: true })
}
