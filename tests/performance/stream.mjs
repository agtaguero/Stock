// Keep both processes on the same host clock. The first phase uses a timed
// source backend. Recovery uses the ordinary executable embedded in the .deb.
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect } from '@playwright/test'
import { credentials, remote } from '../e2e/local-service.ts'
import { demo, launch } from '../e2e/fixture.ts'

const samples = Number(process.argv[2] ?? 100)
const restarts = Number(process.argv[3] ?? 20)
assert.ok(Number.isInteger(samples) && samples >= 1 && samples <= 600)
assert.ok(Number.isInteger(restarts) && restarts >= 1 && restarts <= 100)
const tmp = resolve('tmp')
await mkdir(tmp, { recursive: true })
const home = await mkdtemp(join(tmp, 'tls-'))
const { cert, key, auth, secret, data } = await credentials(join(home, 'service'))
const ticks = new Map()
const log = (name, row) => console.log(JSON.stringify({ name, status: 'ok', ...row }))

async function connect({ app, page }, port) {
  await demo(page)
  await page.locator('#settings-backend').click()
  await page.getByPlaceholder('https://host.example.org:9218').fill('https://127.0.0.1:' + port)
  await page.locator('input[type=password]').fill(secret)
  await page.getByRole('button', { name: '验证并连接' }).click()
  await demo(page)
  const status = await page.evaluate(() => window.guanchao.status())
  assert.equal(status.location, 'remote')
  assert.equal(status.ai || status.trading, false)
  await app.evaluate(({ BrowserWindow }) => {
    // Observe the test process only. Never collect headers, addresses or request bodies.
    const wc = BrowserWindow.getAllWindows()[0].webContents
    const send = wc.send.bind(wc)
    const get = globalThis.fetch
    globalThis.seen = []
    globalThis.requests = []
    const measured = (channel, ...args) => {
      if (channel === 'stock:message' && args[1]?.type === 'data') {
        const { sequence, at } = args[1].frame.delta
        globalThis.seen.push({ sequence, at, ipc: Date.now() })
      }
      return send(channel, ...args)
    }
    Object.defineProperty(wc, 'send', { value: measured })
    globalThis.fetch = async (url, options) => {
      const start = Date.now()
      const result = await get(url, options)
      if (String(url).includes('/v1/detail/DEMO01?')) {
        const at = new URL(url).searchParams.get('at')
        globalThis.requests.push({ at, headers: Date.now(), start })
      }
      return result
    }
  })
  await page.evaluate(() => {
    const frames = []
    window.observedFrames = frames
    let last = '14:32:08'
    function inspect() {
      const current = document.querySelector('.desktop')
      const time = current?.dataset.at
      if (time && time !== last && !document.querySelector('.status-strip')) {
        const heading = document.querySelector('[data-testid=headline]')?.getAttribute('aria-label')
        const chart = document.querySelector('.financial-chart')?.getAttribute('aria-label')
        const watch = document.querySelector('#watch-DEMO01')?.getAttribute('aria-label')
        if (
          current.dataset.symbol === 'DEMO01' &&
          heading?.endsWith(time) &&
          chart?.endsWith(time) &&
          watch?.endsWith(time) &&
          chart.startsWith('澄远动力 ') &&
          heading.startsWith('澄远动力 ') &&
          watch.startsWith('澄远动力 DEMO01 ')
        ) {
          const price = Number(heading.split(' ')[1])
          if (price === Number(watch.split(' ')[2])) {
            const ready = Date.now()
            last = time
            requestAnimationFrame(() => frames.push({ time, ready, next: Date.now(), price }))
          }
        }
      }
      requestAnimationFrame(inspect)
    }
    inspect()
  })
  await page.getByRole('button', { name: '播放演示', exact: true }).click()
  return status
}

async function latest(page, after) {
  await page.waitForFunction(
    t => {
      const frame = window.observedFrames.at(-1)
      return frame && frame.time > t && !document.querySelector('.status-strip')
    },
    after,
    { timeout: 22000 },
  )
  return page.evaluate(t => window.observedFrames.find(frame => frame.time > t), after)
}
let server,
  session,
  phase = 'start'
try {
  server = await remote(data, cert, key, auth, 0, tick => ticks.set(tick.at, tick))
  session = await launch(join(home, 'profile'), cert)
  const { app, page } = session
  const initial = await connect(session, server.ready.port)
  const observed = sequence =>
    app.evaluate((_, seq) => {
      const event = globalThis.seen.find(row => row.sequence === seq)
      return { event, request: globalThis.requests.find(row => row.at === event?.at) }
    }, sequence)
  let previous = await page.evaluate(() => window.guanchao.snapshot('14:32:08'))
  phase = 'stream'
  for (let i = 0; i < samples; i++) {
    const frame = await latest(page, previous.at)
    await expect.poll(() => ticks.has(frame.time)).toBe(true)
    const event = ticks.get(frame.time)
    assert.equal(event.sequence, previous.sequence + 1)
    const { event: dispatch, request } = await observed(event.sequence)
    assert.ok(dispatch)
    assert.equal(dispatch.at, event.at)
    assert.equal(frame.price, event.price)
    assert.ok(
      frame.next >= frame.ready && frame.ready >= event.finished && event.finished >= event.started,
    )
    log(phase, {
      sequence: event.sequence,
      work_ms: event.finished - event.started,
      thread_ms: event.thread_ms,
      wall_ms: event.wall_ms,
      ipc_ms: dispatch.ipc - event.finished,
      detail_headers_ms: request ? request.headers - request.start : null,
      render_ms: frame.ready - dispatch.ipc,
      ready_ms: frame.ready - event.started,
      next_ms: frame.next - event.started,
    })
    previous = event
  }
  phase = 'service_recovery'
  for (let i = 0; i < restarts; i++) {
    const began = Date.now()
    const { instance, port } = server.ready
    await server.stop()
    await expect(page.locator('.status-strip')).toBeVisible()
    // A full trade second may pass while the previous result is being validated.
    const extra = await app.evaluate(
      (_, seq) => globalThis.seen.filter(e => e.sequence > seq),
      previous.sequence,
    )
    for (const item of extra) {
      assert.equal(item.sequence, previous.sequence + 1)
      previous = item
    }
    server = await remote(data, cert, key, auth, port)
    assert.notEqual(server.ready.instance, instance)
    const frame = await latest(page, previous.at)
    const { event: dispatch } = await observed(previous.sequence + 1)
    assert.equal(dispatch.at, frame.time)
    const snapshot = await page.evaluate(t => window.guanchao.snapshot(t), frame.time)
    const status = await page.evaluate(() => window.guanchao.status())
    assert.equal(status.database, initial.database)
    assert.equal(status.instance, server.ready.instance)
    assert.equal(status.subscriptions, 1)
    assert.equal(snapshot.dataset, initial.dataset)
    assert.equal(snapshot.sequence, previous.sequence + 1)
    assert.equal(snapshot.quotes.find(q => q.symbol === 'DEMO01').price, frame.price)
    assert.ok(frame.ready >= server.available && frame.next >= frame.ready)
    log(phase, {
      sequence: snapshot.sequence,
      extra: extra.length,
      restart_ms: server.available - began,
      ipc_ms: dispatch.ipc - server.available,
      ready_ms: frame.ready - server.available,
      next_ms: frame.next - server.available,
      total_ms: frame.next - began,
    })
    previous = snapshot
  }
  await page.getByRole('button', { name: '暂停演示', exact: true }).click()
  log('end', { samples, restarts })
} catch (error) {
  console.log(
    JSON.stringify({ name: phase, status: error?.name === 'TimeoutError' ? 'timeout' : 'failure' }),
  )
  throw error
} finally {
  try {
    await session?.close()
  } finally {
    await server?.stop()
    await rm(home, { recursive: true, force: true })
  }
}
