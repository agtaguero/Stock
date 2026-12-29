// One installed server, three windows, two independent clocks. Use temporary profiles only.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect } from '@playwright/test'
import { launch, demo, at, moment, resize } from '../e2e/fixture.ts'
import { resources } from './linux.mjs'

const samples = Number(process.argv[2] ?? 100)
const research = process.argv[3] === '--research'
assert.ok(process.argv.length <= 3 || (research && process.argv.length === 4))
let researchResult
assert.ok(Number.isSafeInteger(samples) && samples >= 1 && samples <= 200)
const out = resolve('tmp')
await mkdir(out, { recursive: true })
const tmp = await mkdtemp(join(out, 'combination-'))
const { app, page, close } = await launch(tmp)
const output = (name, details) => console.log(JSON.stringify({ name, ...details }))
const status = () => page.evaluate(() => window.guanchao.status())
const round = x => Math.round(x * 100) / 100
const startTime = '14:32:08'
const symbols = ['DEMO01', 'DEMO04', 'DEMO03', 'DEMO02']
let phase = 'setup',
  serial = 0,
  batch

async function secondary(mode) {
  await page.locator('#multi-screen').click()
  await page.getByRole('radio', { name: mode }).click()
  const event = app.waitForEvent('window')
  await page.getByRole('button', { name: /新开副窗/ }).click()
  const child = await event
  await at(child, 'DEMO01', startTime)
  return child
}

async function instrument(win) {
  // DOM and canvas must agree before we count a frame. Record dates on the
  // same machine clock, without including Playwright wait time in the result.
  return win.evaluateHandle(() => {
    const monitor = { pending: null }
    monitor.arm = id => {
      monitor.pending = new Promise(resolve => {
        const deadline = performance.now() + 6000
        const read = () => {
          const q = s => document.querySelector(s)
          const head = q('[data-testid=headline]')?.getAttribute('aria-label')
          const watch = q('#watch-' + id)?.getAttribute('aria-label')
          const chart = q('.financial-chart')?.getAttribute('aria-label')
          const name = watch?.split(' ')[0]
          if (
            name &&
            q('.desktop')?.dataset.symbol === id &&
            head?.startsWith(name + ' ') &&
            head.endsWith('14:32:08') &&
            chart?.startsWith(name + ' ') &&
            chart.endsWith('14:32:08') &&
            Number(head.split(' ')[1]) === Number(watch.split(' ')[2]) &&
            q('.chart-body canvas:last-of-type')?.width > 0 &&
            q('#watch-' + id)?.getAttribute('aria-selected') === 'true'
          ) {
            const ready = Date.now()
            requestAnimationFrame(() => resolve({ ready, next: Date.now() }))
          } else if (performance.now() > deadline) resolve(null)
          else requestAnimationFrame(read)
        }
        requestAnimationFrame(read)
      })
    }
    return monitor
  })
}

async function observeLoad(win) {
  // A MutationObserver sees each completed React commit even when the
  // secondary window is covered. No sampling of private storage or input.
  await win.locator('#settings-data').click()
  await win.getByRole('button', { name: '打开行情负载检查' }).click()
  await win.locator('#load-watch').click()
  await expect(win.locator('#load-watch')).toContainText('300')
  await expect(win.locator('#load-time')).toHaveText(startTime)
  const record = await win.evaluateHandle(() => {
    const clock = document.getElementById('load-time')
    const frames = []
    const last = () => frames.at(-1)?.sequence || 0
    const changes = new MutationObserver(() => {
      const seq = Number(clock.dataset.sequence)
      if (seq === last()) return
      const t = clock.textContent
      const item = document.getElementById('load-row-TEST0001')
      const main = document.getElementById('load-current')
      const price = main?.querySelector('.load-title b')?.textContent
      const expected = (995 + 8 - Math.abs((seq % 16) - 8)) / 100
      const stamp = new Date((14 * 3600 + 32 * 60 + 8 + seq) * 1000).toISOString().slice(11, 19)
      const ok =
        seq === last() + 1 &&
        t === stamp &&
        item?.dataset.time === t &&
        main?.dataset.time === t &&
        main.dataset.symbol === 'TEST0001' &&
        Number(price) === expected &&
        !!item.textContent?.includes(price) &&
        document.querySelector('.load-scroll')?.getAttribute('aria-label') === '合成证券 300 只'
      frames.push({ sequence: seq, ok, at: performance.now() })
    })
    changes.observe(clock, { attributes: true, childList: true, characterData: true, subtree: true })
    return { frames, stop: () => changes.disconnect() }
  })
  await win.locator('#load-play').click()
  await expect.poll(() => record.evaluate(log => log.frames.length)).toBeGreaterThan(0)
  return record
}

async function worker(kind) {
  const t = performance.now()
  if (kind === 'backfill') {
    const res = await page.evaluate(() => window.guanchao.prepare('minute'))
    assert.equal(res.count, 19278)
    if (batch) assert.deepEqual([res.id, res.sha256], [batch.id, batch.sha256])
    batch = res
  } else if (kind === 'factor') {
    const res = await page.evaluate(
      id => window.guanchao.verify({ kind: 'minute', batchId: id, symbol: 'DEMO01' }),
      batch.id,
    )
    assert.equal(res.volume_ratio, 8.06)
    assert.equal(res.volume_shares, 564200)
    assert.equal(res.batch_id, batch.id)
    assert.equal(res.file_sha256, batch.sha256)
  } else {
    const { load } = await page.evaluate(() => window.guanchao.verify({ kind: 'stress' }))
    assert.equal(load.quote_count, 5000)
    assert.equal(load.history_count, 5000)
    assert.equal(load.sha256, '364ecc2bf95f208a9327e58c1f0980ac07cbd922c1d1b9031c83255676aa3e4a')
  }
  output('job', { kind, ms: round(performance.now() - t), status: 'ok' })
}

try {
  await demo(page)
  const follow = await secondary('跟随主窗')
  const pinned = await secondary('锁定时间')
  await resize(app, follow, 1180, 757)
  await resize(app, pinned, 1180, 757)
  const base = await status()
  const probe = research
    ? (await import('./mixed-research.mjs')).researchProbe(page, base.database)
    : null
  const load = await observeLoad(pinned)
  const mainClock = await instrument(page),
    mirrorClock = await instrument(follow)
  const counters = async name => {
    const state = await status()
    assert.ok(
      !state.ai &&
        !state.trading &&
        state.database === base.database &&
        state.instance === base.instance,
    )
    assert.equal(state.subscriptions, 0)
    assert.equal(app.windows().length, 3)
    output('resource', {
      phase: name,
      ...resources(app),
      busy: state.busy,
      events: await load.evaluate(log => log.frames.length),
    })
  }
  async function change() {
    const id = symbols[++serial % symbols.length]
    await Promise.all([mainClock, mirrorClock].map(h => h.evaluate((m, s) => m.arm(s), id)))
    const start = await page.evaluate(id => {
      const row = document.getElementById('watch-' + id)
      const start = Date.now()
      row.click()
      return start
    }, id)
    const [a, b] = await Promise.all([mainClock, mirrorClock].map(h => h.evaluate(m => m.pending)))
    assert.ok(a && b, 'incorrect frame or switch timeout')
    assert.ok(a.ready >= start && b.ready >= start && a.next >= a.ready && b.next >= b.ready)
    return { symbol: id, ready_ms: a.ready - start, next_ms: a.next - start, follow_ms: b.next - start }
  }
  for (let j = 0; j < 4; j++) await change()
  for (phase of ['baseline', 'backfill', 'factor', 'stress']) {
    let good = 0,
      attempts = 0
    await counters(phase + '-start')
    while (good < samples) {
      const busy = phase !== 'baseline'
      let finished = false
      let failure
      const job = busy
        ? worker(phase)
            .catch(e => {
              failure = e
            })
            .finally(() => {
              finished = true
            })
        : null
      if (busy) await expect.poll(async () => finished || (await status()).busy).toBe(true)
      let sampled = false
      while (!finished && good < samples) {
        const before = probe ? await probe.before() : undefined
        if ((await status()).busy !== busy) break
        const sample = await change()
        attempts++
        const sameWorkerState = (await status()).busy === busy
        const after = probe ? await probe.after() : undefined
        const confirmed = sameWorkerState && before === after
        if (!sampled) {
          await counters(phase + '-active')
          sampled = true
        }
        if (confirmed) good++
        output('switch', {
          phase,
          attempt: attempts,
          confirmed,
          status: 'ok',
          ...sample,
          ...(probe ? { planBefore: before, planAfter: after, sameWorkerState } : {}),
        })
      }
      if (job) await job
      if (failure) throw failure
      assert.ok(
        attempts < samples * 4 + 20 && sampled,
        'worker ended before a sample or too many unconfirmed samples',
      )
    }
    assert.equal((await status()).busy, false)
    await counters(phase + '-end')
  }
  if (probe) researchResult = await probe.finish()
  phase = 'replay'
  await page.getByTestId('watch-DEMO01').click()
  await at(follow, 'DEMO01', startTime)
  const work = worker('backfill')
  await expect.poll(async () => (await status()).busy).toBe(true)
  for (const [index, clock] of ['10:32:59', '10:33:00', '10:33:01', '10:33:05', '10:32:59'].entries()) {
    await resize(app, follow, [930, 1240, 1180, 1440, 1180][index], 757)
    await moment(page, clock)
    await Promise.all([
      at(page, 'DEMO01', clock),
      at(follow, 'DEMO01', clock),
      at(pinned, 'DEMO01', startTime),
    ])
    if (clock === '10:32:59')
      await expect(page.getByTestId('why-panel')).not.toContainText(/5,642|已派工/)
    output('replay', { clock, busy: (await status()).busy })
  }
  await work
  await page.getByRole('button', { name: '回到现在', exact: true }).click()
  await at(follow, 'DEMO01', startTime)
  await expect
    .poll(() => load.evaluate(log => log.frames.length), { timeout: Math.max(15000, samples * 1800) })
    .toBeGreaterThanOrEqual(samples)
  await pinned.locator('#load-play').click()
  const readings = await load.evaluate(log => {
    log.stop()
    return log.frames
  })
  for (const [i, t] of readings.entries()) {
    output('tick', {
      sequence: t.sequence,
      ok: t.ok,
      interval_ms: i ? round(t.at - readings[i - 1].at) : null,
    })
    assert.ok(t.ok && t.sequence === i + 1)
  }
  await counters('recovered')
  await pinned.close()
  await follow.close()
  await expect.poll(() => app.windows().length).toBe(1)
  await at(page, 'DEMO01', startTime)
  output('single', resources(app))
} catch (error) {
  output('failure', { phase, status: error?.name === 'TimeoutError' ? 'timeout' : 'failure' })
  throw error
} finally {
  await close()
  await rm(tmp, { recursive: true, force: true })
}
output('end', { samples, research: researchResult })
