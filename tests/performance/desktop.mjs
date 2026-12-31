// Node 24, Linux and a 1x display at least 1440 x 900. All test profiles are isolated.
// Emit every attempt as JSON Lines. A correctness failure ends the run, not just the timer.
import { once } from 'node:events'
import { Worker } from 'node:worker_threads'
import { expect } from '@playwright/test'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { at, demo, launch, resize, moment } from '../e2e/fixture.ts'
import { restartChild, resources } from './linux.mjs'

const samples = Number(process.argv[2] ?? 100)
const starts = Number(process.argv[3] ?? 20)
assert.ok(Number.isInteger(samples) && samples >= 2 && samples <= 1000)
assert.ok(Number.isInteger(starts) && starts >= 1 && starts <= 100)
const folder = resolve('tmp')
await mkdir(folder, { recursive: true })
const root = await mkdtemp(join(folder, 'bench-'))
const output = (name, row) => console.log(JSON.stringify({ name, ...row }))
const relative = () => Math.round(performance.now() * 100) / 100
const sampler = new Worker(new URL('./lag.mjs', import.meta.url))
const elapsed = start => Math.round((performance.now() - start) * 100) / 100
let session,
  operation = 'init'

// Capture the actual DOM input event. The driver waits outside the timed path.
// First rAF with matching DOM+canvas = ready to paint. Second rAF brackets presentation.
async function instrument(page) {
  await page.evaluate(() => {
    const q = selector => document.querySelector(selector)
    const visible = node => node && node.getBoundingClientRect().width > 0
    const state = { timing: null, gaps: [], sampling: false, last: 0 }
    window.desktopBench = state
    const sample = t => {
      if (!state.sampling) return
      if (state.last) state.gaps.push(Math.round((t - state.last) * 100) / 100)
      state.last = t
      requestAnimationFrame(sample)
    }
    state.start = () => {
      state.gaps = []
      state.last = 0
      state.sampling = true
      requestAnimationFrame(sample)
    }
    state.measure = (event, mode, target) => {
      const old = q('.moon-grab')?.getAttribute('aria-valuenow')
      const pred = () => {
        if (mode === 'switch') {
          const entry = q('#watch-' + target)
          const name = entry?.getAttribute('aria-label')?.split(' ')[0]
          return (
            q('.desktop')?.dataset.symbol === target &&
            q('[data-testid=headline]')
              ?.getAttribute('aria-label')
              ?.startsWith(name + ' ') &&
            q('.financial-chart')
              ?.getAttribute('aria-label')
              ?.startsWith(name + ' ') &&
            q('.chart-body canvas:last-of-type')?.width > 0 &&
            entry.getAttribute('aria-selected') === 'true'
          )
        }
        if (mode === 'search')
          return q('#search-row-0')?.textContent.includes(target) && visible(q('#search-row-0'))
        if (mode === 'load')
          return q('#load-current')?.dataset.symbol === target && visible(q('#load-row-' + target))
        if (mode === 'drag') {
          const thumb = q('.moon-grab.dragging')
          return (
            thumb &&
            Number.isFinite(Number(thumb.getAttribute('aria-valuenow'))) &&
            thumb.getAttribute('aria-valuenow') !== old &&
            thumb.getAttribute('aria-valuetext').endsWith(thumb.querySelector('b').textContent)
          )
        }
        if (mode === 'release')
          return (
            q('.desktop')?.dataset.at === target &&
            q('[data-testid=headline]')?.getAttribute('aria-label')?.endsWith(target) &&
            q('.financial-chart')?.getAttribute('aria-label')?.endsWith(target)
          )
        return false
      }
      state.timing = new Promise((resolve, reject) => {
        const fail = setTimeout(() => reject(new Error('UI target did not arrive: ' + mode)), 5000)
        document.addEventListener(
          event,
          () => {
            const t0 = performance.now()
            const check = () => {
              if (!pred()) {
                if (performance.now() - t0 < 5000) requestAnimationFrame(check)
                return
              }
              const ready = performance.now() - t0
              requestAnimationFrame(() => {
                clearTimeout(fail)
                resolve({
                  ready_ms: Math.round(ready * 100) / 100,
                  next_ms: Math.round((performance.now() - t0) * 100) / 100,
                })
              })
            }
            requestAnimationFrame(check)
          },
          { once: true, capture: true },
        )
      })
    }
  })
}
async function measure(page, mode, event, target, action) {
  operation = mode
  await page.evaluate(args => window.desktopBench.measure(...args), [event, mode, target])
  // These bounds include driver overhead. They align the observation with
  // the independent timer without changing either renderer measurement.
  const from_ms = relative()
  await action()
  const metric = await page.evaluate(() => window.desktopBench.timing)
  output(mode, { status: 'ok', from_ms, until_ms: relative(), ...metric })
}
async function animation(page, name, actions, iterations) {
  const from_ms = relative()
  await page.evaluate(() => window.desktopBench.start())
  await actions()
  const gaps = await page.evaluate(() => {
    window.desktopBench.sampling = false
    return window.desktopBench.gaps
  })
  output('animation', { kind: name, iterations, from_ms, until_ms: relative(), intervals_ms: gaps })
}

async function afterFrames(page, ms) {
  // Measure a complete transition window using the compositor's frame clock.
  await page.evaluate(
    ms =>
      new Promise(resolve => {
        const start = performance.now()
        function paint(now) {
          if (now - start >= ms) resolve()
          else requestAnimationFrame(paint)
        }
        requestAnimationFrame(paint)
      }),
    ms,
  )
}

async function transitions(app, page) {
  await moment(page, '盘中 14:32:08')
  await at(page, 'DEMO01', '14:32:08')
  await resize(app, page, 1180, 757)
  // Chromium can report 1180px while React still reserves the wide inspector's column.
  // Verify the narrow layout before taking the reference width, outside animation timing.
  const desktop = page.locator('.desktop')
  await expect(desktop).toHaveAttribute('data-right', 'false')
  await expect(page.locator('.inspector')).toHaveCount(0)
  const chart = page.locator('.financial-chart')
  const x = async () => chart.evaluate(el => el.getBoundingClientRect().width)
  const width = await x()
  operation = 'drawer'
  await animation(
    page,
    'drawer',
    async () => {
      for (let i = 0; i < samples; i++) {
        await page.keyboard.press('w')
        await expect(page.locator('.inspector.drawer')).toBeVisible()
        await afterFrames(page, 170)
        assert.equal(await x(), width)
        await page.keyboard.press('Escape')
        await expect(page.locator('.inspector.drawer')).toHaveCount(0)
      }
    },
    samples,
  )
  assert.equal(await x(), width)
  await resize(app, page, 1440, 900)
  await expect(desktop).toHaveAttribute('data-right', 'true')
  await expect(page.locator('.inspector:not(.drawer)')).toBeVisible()
  await page.locator('#time-display').click()
  await page.getByLabel('回看时间').fill('11:20:08')
  await page.getByRole('button', { name: '开始回看' }).click()
  await at(page, 'DEMO01', '11:20:08')
  await page.getByRole('radio', { name: '盘口', exact: true }).click()
  const baseline = () =>
    chart.evaluate(
      el =>
        el.querySelector('.chart-body').getBoundingClientRect().top +
        parseFloat(getComputedStyle(el).getPropertyValue('--water-y')),
    )
  await afterFrames(page, 320)
  const original = await baseline()
  // Both charts are confirmed before samples begin.
  for (const id of ['DEMO13', 'DEMO01']) {
    await page.getByTestId('watch-' + id).click()
    await at(page, id, '11:20:08')
    await afterFrames(page, 320)
  }
  operation = 'scale'
  await animation(
    page,
    'scale',
    async () => {
      for (let i = 0; i < samples; i++) {
        const id = i % 2 ? 'DEMO01' : 'DEMO13'
        await page.getByTestId('watch-' + id).click()
        await at(page, id, '11:20:08')
        await expect(chart).toHaveAttribute('aria-label', i % 2 ? /尺度 ±3%/ : /尺度 ±10%/)
        await afterFrames(page, 320)
        assert.ok(Math.abs((await baseline()) - original) <= 1)
      }
    },
    samples,
  )
}

async function restart() {
  const { page } = session
  const current = () => page.locator('.desktop').getAttribute('data-at')
  const before = await page.evaluate(() => window.guanchao.status())
  const at0 = await current()
  assert.equal(before.subscriptions, 1)
  const start = performance.now()
  restartChild(session)
  await page.locator('.status-strip').waitFor({ state: 'visible', timeout: 15000 })
  const interrupted = elapsed(start)
  await page.waitForFunction(
    t => {
      const now = document.querySelector('.desktop')?.dataset.at
      return (
        now > t &&
        !document.querySelector('.status-strip') &&
        document.querySelector('[data-testid=headline]')?.getAttribute('aria-label')?.endsWith(now) &&
        document.querySelector('.financial-chart')?.getAttribute('aria-label')?.endsWith(now)
      )
    },
    at0,
    { timeout: 25000 },
  )
  const resumed = elapsed(start)
  const after = await page.evaluate(() => window.guanchao.status())
  assert.notEqual(before.instance, after.instance)
  assert.equal(before.database, after.database)
  assert.equal(after.subscriptions, 1)
  const snap = await page.evaluate(t => window.guanchao.snapshot(t), await current())
  assert.equal(snap.dataset, after.dataset)
  assert.ok(snap.sequence > 0)
  output(operation, { status: 'ok', interrupted_ms: interrupted, ms: resumed })
}

try {
  assert.deepEqual(await once(sampler, 'message'), ['ready'])
  for (let iteration = 0; iteration <= starts; iteration++) {
    operation = iteration ? 'launch' : 'first_launch'
    const began = performance.now()
    session = await launch(root)
    const { page } = session
    // Measure the slow path beyond the 5 s target without losing the duration.
    // Use the same default page timeout as the history startup probe.
    const loaded = performance.now()
    await page.getByText('从第一只自选股开始').waitFor({ state: 'visible' })
    const visible = performance.now()
    await page.keyboard.press('Control+k')
    await page.getByRole('combobox').fill('澄远')
    await expect(page.locator('#search-row-0')).toContainText('DEMO01')
    output(operation, {
      status: 'ok',
      ms: elapsed(began),
      pre_search_ms: Math.round((visible - began) * 100) / 100,
      visible_ms: Math.round((visible - loaded) * 100) / 100,
    })
    await page.keyboard.press('Escape')
    if (iteration < starts) {
      await session.close()
      session = undefined
    }
  }
  const { page, app } = session
  await demo(page)
  await page.evaluate(() => document.fonts.ready)
  await instrument(page)
  const stocks = ['DEMO01', 'DEMO02', 'DEMO03', 'DEMO04']
  for (const id of stocks) {
    await page.getByTestId('watch-' + id).click()
    await at(page, id, '14:32:08')
  }
  output('warmup', {
    ...resources(app),
    ...(await page.evaluate(() => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio }))),
  })
  await animation(page, 'switch', async () => {
    for (let i = 0; i < samples; i++) {
      const id = stocks[i % stocks.length]
      await measure(page, 'switch', 'click', id, () => page.getByTestId('watch-' + id).click())
    }
  })
  await page.getByTestId('watch-DEMO01').click()
  await at(page, 'DEMO01', '14:32:08')
  const slider = page.getByRole('slider', { name: '月亮时间轴' })
  const grip = await slider.boundingBox()
  const body = await page.locator('.chart-body').boundingBox()
  const y = grip.y + grip.height / 2
  await page.mouse.move(grip.x + grip.width / 2, y)
  await page.mouse.down()
  await animation(page, 'drag', async () => {
    for (let i = 0; i < samples; i++) {
      // Move in 100 distinct steps without crossing the 10:33 magnetic snap target.
      const x = body.x + body.width * (0.77 - (0.42 * (i % 100)) / 99)
      await measure(page, 'drag', 'pointermove', '', () => page.mouse.move(x, y))
    }
  })
  const time = (await slider.getAttribute('aria-valuetext')).slice(-8)
  await measure(page, 'release', 'pointerup', time, () => page.mouse.up())
  await at(page, 'DEMO01', time)
  await page.getByRole('button', { name: '回到现在', exact: true }).click()
  await at(page, 'DEMO01', '14:32:08')
  await page.keyboard.press('Control+k')
  const box = page.getByRole('combobox')
  for (let i = 0; i < samples; i++) {
    const idx = i % stocks.length
    await measure(page, 'search', 'input', stocks[idx], () =>
      box.fill(['澄远', '松云', '白杉', '北榆'][idx]),
    )
  }
  await page.keyboard.press('Escape')
  operation = 'load_mount'
  await page.locator('#settings-data').click()
  const launchLoad = page.getByRole('button', { name: '打开行情负载检查' })
  await launchLoad.waitFor()
  const loadStart = performance.now()
  await launchLoad.click()
  await expect(page.locator('#load-current')).toHaveAttribute('data-symbol', 'TEST0001')
  output(operation, { status: 'ok', ms: elapsed(loadStart), ...resources(app) })
  const query = page.locator('#load-query')
  for (let i = 0; i < samples; i++) {
    const target = 'TEST' + String([5000, 2, 3547, 37][i % 4]).padStart(4, '0')
    await measure(page, 'load', 'input', target, () => query.fill(target))
  }
  await query.fill('')
  await page.locator('#load-all').click()
  await page.locator('#load-stress').click()
  await page.locator('#load-row-TEST0001').hover()
  await animation(page, 'scroll_with_worker', async () => {
    for (let i = 0; i < 60; i++) {
      await page.mouse.wheel(0, i < 30 ? 850 : -850)
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => r())))
    }
  })
  await expect(page.locator('#load-stress')).toHaveAttribute('data-phase', 'done', { timeout: 30000 })
  // The load check is a second modal inside the data centre. P1.8 also
  // cancelled its parent. From P1.9 each Escape dismisses just one layer.
  await expect(page.locator('dialog.load-sheet[open]')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.locator('dialog.load-sheet[open]')).toHaveCount(0)
  const centre = page.locator('dialog.data-centre[open]')
  if (await centre.count()) {
    await expect(centre).toHaveAccessibleName('数据中心')
    await page.keyboard.press('Escape')
  }
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await page.getByRole('button', { name: '播放演示', exact: true }).click()
  await expect
    .poll(async () => page.evaluate(async () => (await window.guanchao.status()).subscriptions))
    .toBe(1)
  operation = 'restart_to_tick'
  for (let i = 0; i < starts; i++) await restart()
  await page.getByRole('button', { name: '暂停演示', exact: true }).click()
  await expect
    .poll(async () => page.evaluate(async () => (await window.guanchao.status()).subscriptions))
    .toBe(0)
  await transitions(app, page)
  const result = once(sampler, 'message')
  sampler.postMessage('finish')
  output('scheduler', (await result)[0])
  output('end', { ...resources(app), timed_launch: true })
} catch (error) {
  output(operation, { status: error?.name === 'TimeoutError' ? 'timeout' : 'failure' })
  throw error
} finally {
  await sampler.terminate()
  if (session) await session.close()
  await rm(root, { recursive: true, force: true })
}
