// Only synthetic disclosure rows are supplied to this installed, isolated desktop.
// Do not force a garbage collection or return large objects through the test driver.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { launch, demo } from '../e2e/fixture.ts'
import { resources } from './linux.mjs'
import { installStatements } from './statement-work.mjs'

const [, , level, format] = process.argv
assert.equal(process.argv.length, 4)
assert.ok(level === 'trial' || level === 'full')
assert.ok(format === 'income' || format === 'disclosures')
const jobs = level === 'full' ? 1200 : 40
const step = 20
const base = resolve('tmp')
await mkdir(base, { recursive: true })
const root = await mkdtemp(join(base, 'disclosure-memory-'))
const { app, page, close } = await launch(root)
const log = record => console.log(JSON.stringify(record))
try {
  await demo(page)
  const initial = await page.evaluate(() => window.guanchao.status())
  assert.equal(initial.location, 'local')
  assert.equal(initial.ai || initial.trading || initial.busy, false)
  const session = await page.context().newCDPSession(page)
  const renderer = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.getOSProcessId(),
  )
  const { version, ...setup } = await page.evaluate(installStatements, format === 'disclosures')
  assert.equal(version, 0)
  assert.equal(setup.bytes, format === 'disclosures' ? 350376 : 262220)
  async function runBatch(count) {
    const times = []
    let payload
    for (let n = 0; n < count; n++) {
      const start = performance.now()
      payload = await window.verifyStatementPair()
      times.push(Math.round((performance.now() - start) * 1000))
    }
    return { times, payload }
  }
  log({ kind: 'setup', jobs, step, format, ...setup })
  const start = performance.now()
  async function record(kind, index, batch) {
    const counts = resources(app)
    const [heap, usage, mainUsage, js] = await Promise.all([
      session.send('Runtime.getHeapUsage'),
      readFile('/proc/' + renderer + '/smaps_rollup', 'utf8'),
      readFile('/proc/' + app.process().pid + '/smaps_rollup', 'utf8'),
      app.evaluate(() => {
        const { heapUsed, external, arrayBuffers } = process.memoryUsage()
        return { heapUsed, external, arrayBuffers }
      }),
    ])
    const mainKiB = Number(mainUsage.match(/^Pss:\s+(\d+) kB$/m)?.[1])
    assert.ok(mainKiB > 0 && js.heapUsed > 0 && js.external > 0)
    const rendererKiB = Number(usage.match(/^Pss:\s+(\d+) kB$/m)?.[1])
    assert.ok(rendererKiB > 0 && heap.usedSize > 0)
    log({
      kind,
      index,
      elapsed_ms: Math.round(performance.now() - start),
      ...counts,
      mainKiB,
      mainHeapKiB: Math.round(js.heapUsed / 1024),
      mainExternalKiB: Math.round(js.external / 1024),
      mainBuffersKiB: Math.round(js.arrayBuffers / 1024),
      rendererKiB,
      heapKiB: Math.round(heap.usedSize / 1024),
      backingKiB: Math.round(heap.backingStorageSize / 1024),
      ...batch,
    })
  }
  await record('before', 0)
  let payload
  for (let i = step; i <= jobs; i += step) {
    const batch = await page.evaluate(runBatch, step)
    assert.equal(batch.times.length, step)
    if (!payload) payload = batch.payload
    assert.equal(batch.payload, payload)
    await record('batch', i, batch)
  }
  const done = performance.now()
  for (const interval of level === 'full' ? [1, 5, 15, 30, 60] : [1, 3]) {
    await delay(Math.max(0, interval * 1000 - (performance.now() - done)))
    await record('rest', interval)
  }
  const current = await page.evaluate(() => window.guanchao.status())
  assert.equal(current.database, initial.database)
  assert.equal(current.instance, initial.instance)
  assert.equal(current.subscriptions, 0)
  assert.equal(current.ai || current.trading || current.busy, false)
  assert.equal(await page.evaluate(async () => (await window.guanchao.dailyEditions()).length), 0)
  await session.detach()
  log({
    kind: 'complete',
    jobs,
    checkedRows: jobs * setup.rows,
    checkedFields: jobs * setup.rows * setup.fields,
    editions: 0,
    payload,
  })
} finally {
  await close()
  await rm(root, { recursive: true, force: true })
}
