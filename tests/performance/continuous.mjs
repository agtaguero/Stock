// One uninterrupted, real-time session. A short bridge check ends at the final
// tick, so even a quick run tests normal termination, not just cancellation.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { launch, demo, at } from '../e2e/fixture.ts'
import { resources } from './linux.mjs'

const mode = process.argv[2]
assert.ok(mode === 'bridge' || mode === 'display')
const last = (17 * 60 + 20 - 9 * 60 - 30) * 60
const mid = (14 * 60 + 32 - 9 * 60 - 30) * 60 + 8
const limit = mode === 'bridge' ? last : last - mid
const count = Number(process.argv[3] ?? limit)
assert.ok(Number.isSafeInteger(count) && count > 1 && count <= limit && process.argv.length <= 4)
const start = mode === 'bridge' ? last - count : mid
// Sandboxed Chromium children may deny /proc access even to the test user.
// A short smoke check may still verify the stream. Never report partial totals
// or allow a full session to proceed with an unmeasured process tree.
function measureProcesses() {
  try {
    return resources(app)
  } catch (error) {
    if (count === limit || !['EACCES', 'EPERM'].includes(error.code)) throw error
    return { resource_error: error.code }
  }
}

function clock(sequence) {
  const seconds = 34200 + sequence
  return [Math.trunc(seconds / 3600), Math.trunc(seconds / 60) % 60, seconds % 60]
    .map(n => String(n).padStart(2, '0'))
    .join(':')
}
function merge(before, delta) {
  const changes = new Map(delta.map(q => [q.symbol, q]))
  assert.equal(changes.size, delta.length)
  const rows = before.map(q => {
    const next = changes.get(q.symbol)
    changes.delete(q.symbol)
    return next ?? q
  })
  assert.equal(changes.size, 0)
  return rows
}
const log = record => console.log(JSON.stringify(record))
const folder = await mkdtemp(join(tmpdir(), 'gc-continuous-'))
const { page, app, close } = await launch(folder)
const health = () => page.evaluate(() => window.guanchao.status())
const snapshot = sequence => page.evaluate(time => window.guanchao.snapshot(time), clock(sequence))

// Observe the regular preload stream. No transport mocking, time scaling or
// source data in the log. Compare every reconstructed snapshot to a fresh read.
async function bridge(initial, sample) {
  const queue = await page.evaluateHandle(
    ({ at, sequence, dataset }) => {
      const buffer = []
      let next
      const stop = window.guanchao.stream({ at, sequence, dataset }, 'demo', message => {
        const payload = { message, us: Math.round(performance.now() * 1000) }
        if (next) next(payload)
        else buffer.push(payload)
      })
      return {
        stop,
        take() {
          if (buffer.length) return buffer.shift()
          return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('No event within 20 seconds')), 20000)
            next = item => {
              clearTimeout(timer)
              next = undefined
              resolve(item)
            }
          })
        },
      }
    },
    { at: initial.at, sequence: initial.sequence, dataset: initial.dataset },
  )
  let base = initial
  let first, previous
  let connections = 0
  try {
    for (;;) {
      const { message, us } = await queue.evaluate(q => q.take())
      if (message.type === 'status') {
        if (message.status === 'done') break
        assert.ok(['online', 'recovering'].includes(message.status))
        if (message.status === 'online') connections++
        continue
      }
      assert.equal(message.type, 'data')
      const d = message.frame.delta
      assert.equal(d.sequence, base.sequence + 1)
      assert.equal(d.at, clock(d.sequence))
      assert.equal(d.dataset, initial.dataset)
      const target = await snapshot(d.sequence)
      assert.equal(target.date, initial.date)
      assert.equal(target.sequence, d.sequence)
      assert.equal(target.at, d.at)
      assert.equal(target.dataset, d.dataset)
      assert.deepEqual(merge(base.quotes, d.quotes), target.quotes)
      assert.deepEqual(merge(base.indices, d.indices), target.indices)
      assert.deepEqual(d.portfolio ?? base.portfolio, target.portfolio)
      assert.deepEqual([...(base.discoveries ?? []), ...(d.discoveries ?? [])], target.discoveries ?? [])
      first ??= us
      log({
        kind: 'tick',
        sequence: d.sequence,
        elapsed_us: us - first,
        gap_us: previous === undefined ? null : us - previous,
        quotes: d.quotes.length,
        indices: d.indices.length,
        discoveries: d.discoveries?.length ?? 0,
      })
      previous = us
      base = target
      if ((d.sequence - start) % 60 === 0 && d.sequence < last) await sample(d.sequence)
    }
    assert.equal(connections, 1)
    assert.equal(base.sequence, last)
  } finally {
    await queue.evaluate(q => q.stop())
    await queue.dispose()
  }
}

async function display(initial, sample) {
  await at(page, 'DEMO01', initial.at)
  const button = name => page.getByRole('button', { name, exact: true })
  await app.evaluate(({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    const send = wc.send.bind(wc)
    globalThis.outbox = []
    Object.defineProperty(wc, 'send', {
      value: (name, ...args) => {
        if (name === 'stock:message') {
          const m = args[1]
          if (m.type === 'data') {
            const { sequence, at, quotes } = m.frame.delta
            globalThis.outbox.push({
              sequence,
              at,
              ms: Date.now(),
              price: quotes.find(q => q.symbol === 'DEMO01')?.price,
            })
          } else if (m.type === 'status' && m.status === 'offline') {
            globalThis.outbox.push({ offline: true })
          }
        }
        return send(name, ...args)
      },
    })
  })
  const screen = await page.evaluateHandle(begin => {
    const seen = []
    let last = begin
    let running = true
    let next
    const select = selector => document.querySelector(selector)
    const label = selector => select(selector)?.getAttribute('aria-label')
    function observe() {
      if (!running) return
      const desk = select('.desktop')
      const at = desk?.dataset.at
      if (at && at !== last && !select('.status-strip')) {
        const head = label('[data-testid=headline]'),
          chart = label('.financial-chart'),
          watch = label('#watch-DEMO01')
        if (
          desk.dataset.symbol === 'DEMO01' &&
          head?.startsWith('澄远动力 ') &&
          chart?.startsWith('澄远动力 ') &&
          watch?.startsWith('澄远动力 DEMO01 ') &&
          head.endsWith(at) &&
          chart.endsWith(at) &&
          watch.endsWith(at) &&
          select('.chart-body canvas:last-of-type')?.width > 0 &&
          Number(head.split(' ')[1]) === Number(watch.split(' ')[2])
        ) {
          last = at
          const ready = Date.now()
          requestAnimationFrame(() => {
            const event = {
              at,
              price: Number(head.split(' ')[1]),
              ready,
              ms: Date.now(),
              us: Math.round(performance.now() * 1000),
            }
            if (next) next(event)
            else seen.push(event)
          })
        }
      }
      requestAnimationFrame(observe)
    }
    requestAnimationFrame(observe)
    return {
      stop: () => {
        running = false
      },
      take() {
        if (seen.length) return seen.shift()
        return new Promise((resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error('No matching display frame within 20 seconds')),
            20000,
          )
          next = item => {
            clearTimeout(timer)
            next = undefined
            resolve(item)
          }
        })
      },
    }
  }, initial.at)
  let price = initial.quotes.find(q => q.symbol === 'DEMO01').price
  let first, previous
  try {
    await button('播放演示').click()
    for (let i = 1; i <= count; i++) {
      const frame = await screen.evaluate(s => s.take())
      const event = await app.evaluate(() => globalThis.outbox.shift())
      const sequence = start + i
      assert.equal(event?.sequence, sequence)
      assert.equal(event.at, clock(sequence))
      assert.equal(frame.at, event.at)
      price = event.price ?? price
      assert.equal(frame.price, price)
      assert.ok(frame.ms >= frame.ready && frame.ready >= event.ms)
      first ??= frame.us
      log({
        kind: 'tick',
        sequence,
        elapsed_us: frame.us - first,
        gap_us: previous === undefined ? null : frame.us - previous,
        ready_ms: frame.ready - event.ms,
        next_ms: frame.ms - event.ms,
      })
      previous = frame.us
      if (i % 60 === 0 && i < count) await sample(sequence)
    }
    if (count < limit) await button('暂停演示').click()
    await at(page, 'DEMO01', clock(start + count))
    assert.equal(await app.evaluate(() => globalThis.outbox.length), 0)
  } finally {
    await screen.evaluate(s => s.stop())
    await screen.dispose()
  }
}

try {
  await demo(page)
  const original = await health()
  assert.equal(original.location, 'local')
  assert.equal(original.subscriptions, 0)
  assert.equal(original.ai || original.trading || original.busy, false)
  const initial = await snapshot(start)
  assert.equal(initial.sequence, start)
  assert.equal(initial.at, clock(start))
  const sample = async sequence => {
    const state = await health()
    assert.equal(state.instance, original.instance)
    assert.equal(state.database, original.database)
    assert.equal(state.ai || state.trading || state.busy, false)
    assert.equal(state.subscriptions, 1)
    log({ kind: 'sample', sequence, ...measureProcesses() })
  }
  log({
    kind: 'start',
    mode,
    start,
    count,
    quotes: initial.quotes.length,
    indices: initial.indices.length,
    ...measureProcesses(),
  })
  if (mode === 'bridge') await bridge(initial, sample)
  else await display(initial, sample)
  await expect.poll(async () => (await health()).subscriptions, { timeout: 12000 }).toBe(0)
  const end = await health()
  assert.equal(end.instance, original.instance)
  assert.equal(end.database, original.database)
  assert.equal(end.ai || end.trading || end.busy, false)
  assert.deepEqual(await page.evaluate(() => window.guanchao.dailyEditions()), [])
  log({ kind: 'end', sequence: start + count, subscriptions: end.subscriptions, ...measureProcesses() })
} finally {
  await close()
  await rm(folder, { recursive: true, force: true })
}
