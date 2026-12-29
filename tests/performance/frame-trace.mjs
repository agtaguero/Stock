// Diagnostic only. Tracing changes timings. No raw events, call stacks, input
// text, URLs or user data leave this disposable test process.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect } from '@playwright/test'
import { launch, demo, at, resize } from '../e2e/fixture.ts'

const count = Number(process.argv[2] ?? 30)
const mode = process.argv[3] ?? 'scale'
assert.ok(['scale', 'reduced', 'drawer', 'idle'].includes(mode))
assert.ok(Number.isInteger(count) && count >= 2 && count <= 200 && count % 2 === 0)
const root = resolve('tmp')
await mkdir(root, { recursive: true })
const temp = await mkdtemp(join(root, 'frame-timing-'))
const { app, page, close } = await launch(temp)
const ms = n => Math.round(n * 100) / 100
const clock = () => Number(process.hrtime.bigint()) / 1e6
const chart = page.locator('.financial-chart')
const settle = duration =>
  page.evaluate(
    duration =>
      new Promise(resolve => {
        const start = performance.now()
        const frame = () =>
          performance.now() - start >= duration ? resolve() : requestAnimationFrame(frame)
        requestAnimationFrame(frame)
      }),
    duration,
  )

async function change(i) {
  const symbol = i % 2 ? 'DEMO01' : 'DEMO13'
  await page.getByTestId('watch-' + symbol).click()
  await at(page, symbol, '11:20:08')
  await expect(chart).toHaveAttribute('aria-label', i % 2 ? /尺度 ±3%/ : /尺度 ±10%/)
}

function union(rows, a, b) {
  const sorted = rows.filter(([start, end]) => start < b && end > a).sort((x, y) => x[0] - y[0])
  let stop = a,
    total = 0
  for (const [start, end] of sorted) {
    total += Math.max(0, Math.min(b, end) - Math.max(stop, start))
    stop = Math.max(stop, end)
  }
  return ms(total)
}
let timer
try {
  await demo(page)
  await resize(app, page, mode === 'drawer' ? 1180 : 1440, mode === 'drawer' ? 757 : 900)
  await page.locator('#time-display').click()
  await page.getByLabel('回看时间').fill('11:20:08')
  await page.getByRole('button', { name: '开始回看' }).click()
  await at(page, 'DEMO01', '11:20:08')
  if (mode !== 'drawer') await page.getByRole('radio', { name: '盘口', exact: true }).click()
  await page.emulateMedia({ reducedMotion: mode === 'reduced' ? 'reduce' : 'no-preference' })
  for (const i of [0, 1]) {
    await change(i)
    await settle(320)
  }
  const pid = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.getOSProcessId(),
  )
  assert.ok(Number.isSafeInteger(pid) && pid > 1)
  const session = await page.context().newCDPSession(page)
  const buckets = { gc: [], paint: [], script: [], tasks: [] }
  const marks = []
  const paint =
    /^(Paint|Layout|UpdateLayoutTree|PrePaint|Layerize|UpdateLayerTree|CompositeLayers|Commit)$/
  session.on('Tracing.dataCollected', ({ value }) => {
    for (const e of value) {
      if (e.name === 'stock-gap-start' || e.name === 'stock-gap-end') {
        if (e.cat.includes('user_timing'))
          marks.push({ pid: e.pid, tid: e.tid, ts: e.ts / 1000, name: e.name })
        continue
      }
      if (e.pid !== pid || e.tid !== pid || e.ph !== 'X' || !(e.dur > 0)) continue
      const key = /^(V8\.GC|MinorGC|MajorGC|BlinkGC)/.test(e.name)
        ? 'gc'
        : paint.test(e.name)
          ? 'paint'
          : /^(FunctionCall|EvaluateScript|EventDispatch|TimerFire|FireAnimationFrame|RunMicrotasks)$/.test(
                e.name,
              )
            ? 'script'
            : e.name === 'RunTask'
              ? 'tasks'
              : null
      if (key) buckets[key].push([e.ts / 1000, (e.ts + e.dur) / 1000])
    }
  })
  await session.send('Tracing.start', {
    transferMode: 'ReportEvents',
    traceConfig: {
      recordMode: 'recordUntilFull',
      includedCategories: [
        'blink.user_timing',
        'devtools.timeline',
        'v8',
        'disabled-by-default-v8.gc',
        'disabled-by-default-devtools.timeline',
      ],
    },
  })
  const stats = []
  const read = () => {
    const time = clock()
    const [cpu, wait] = readFileSync('/proc/' + pid + '/schedstat', 'utf8')
      .trim()
      .split(/\s+/)
      .map(Number)
    const limited = readFileSync('/sys/fs/cgroup/cpu.stat', 'utf8').match(/^nr_throttled (\d+)/m)
    stats.push({ time, cpu: cpu / 1e6, wait: wait / 1e6, limited: limited ? Number(limited[1]) : null })
  }
  read()
  timer = setInterval(read, 10)
  const start = await page.evaluate(() => {
    const state = { active: true, frames: [] }
    window.meter = state
    const save = raf => {
      if (!state.active) return
      state.frames.push([raf, performance.now()])
      requestAnimationFrame(save)
    }
    requestAnimationFrame(save)
    return performance.mark('stock-gap-start').startTime
  })
  await settle(30)
  for (let i = 0; i < count; i++) {
    if (mode === 'drawer') {
      await page.keyboard.press('w')
      await expect(page.locator('.inspector.drawer')).toBeVisible()
      await settle(170)
      await page.keyboard.press('Escape')
      await expect(page.locator('.inspector.drawer')).toHaveCount(0)
    } else {
      if (mode !== 'idle') await change(i)
      await settle(320)
    }
  }
  const { frames, end } = await page.evaluate(() => {
    window.meter.active = false
    return { frames: window.meter.frames, end: performance.mark('stock-gap-end').startTime }
  })
  clearInterval(timer)
  read()
  const ended = new Promise(resolve => session.once('Tracing.tracingComplete', resolve))
  await session.send('Tracing.end')
  const done = await ended
  await session.detach()
  assert.ok(!done.dataLossOccurred)
  const first = marks.find(m => m.name === 'stock-gap-start')
  const last = marks.find(m => m.name === 'stock-gap-end')
  assert.ok(first && last && first.tid === pid && first.pid === pid && last.tid === pid)
  assert.ok(
    first.ts >= stats[0].time - 2 && last.ts <= stats.at(-1).time + 2,
    'trace and OS clocks disagree',
  )
  assert.ok(Math.abs(last.ts - first.ts - (end - start)) < 3)
  assert.ok(frames.length > 5 && buckets.script.length > 0)
  const dt = first.ts - start
  const long = []
  const gaps = []
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1][1] + dt,
      b = frames[i][1] + dt
    const gap = ms(frames[i][0] - frames[i - 1][0])
    gaps.push(gap)
    if (gap <= 50 && b - a <= 50) continue
    // Enclose callback times in 10ms samples. Record the actual upper
    // bracket width rather than attributing a delayed timer to the app.
    const l = stats.findLast(s => s.time <= a) ?? stats[0]
    const r = stats.find(s => s.time >= b) ?? stats.at(-1)
    long.push({
      frame: i,
      raf_ms: gap,
      callback_ms: ms(b - a),
      sample_span_ms: ms(r.time - l.time),
      renderer_cpu_ms: ms(r.cpu - l.cpu),
      runqueue_ms: ms(r.wait - l.wait),
      cgroup_limit_events: r.limited === null ? null : r.limited - l.limited,
      ...Object.fromEntries(
        Object.entries(buckets).map(([kind, rows]) => [kind + '_ms', union(rows, a, b)]),
      ),
    })
  }
  assert.ok(gaps.every(g => g > 0))
  gaps.sort((a, b) => a - b)
  await at(page, 'DEMO01', '11:20:08')
  console.log(
    JSON.stringify({
      mode,
      actions: count,
      elapsed_ms: ms(end - start),
      frames: gaps.length,
      p95_ms: gaps[Math.ceil(gaps.length * 0.95) - 1],
      max_ms: gaps.at(-1),
      over_50ms: gaps.filter(g => g > 50).length,
      renderer_cpu_ms: ms(stats.at(-1).cpu - stats[0].cpu),
      runqueue_ms: ms(stats.at(-1).wait - stats[0].wait),
      cgroup_limit_events: stats[0].limited === null ? null : stats.at(-1).limited - stats[0].limited,
      observed: Object.fromEntries(Object.entries(buckets).map(([kind, rows]) => [kind, rows.length])),
      long,
    }),
  )
} finally {
  clearInterval(timer)
  await close()
  await rm(temp, { recursive: true, force: true })
}
