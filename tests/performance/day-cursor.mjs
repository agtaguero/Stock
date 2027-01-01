// Measure React commits and the next animation callback separately. The
// quote transport is replaced only in this isolated Playwright process.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch, resize } from '../e2e/fixture.ts'

const [variant, input] = process.argv.slice(2)
const pair = Number(input)
assert.ok(['before', 'after'].includes(variant))
assert.ok(Number.isInteger(pair) && pair >= 1 && pair <= 8 && !process.env.GUANCHAO_APP)
const chart = await readFile('apps/desktop/renderer/quotes/DayChart.tsx')
const digest = createHash('sha256').update(chart).digest('hex')
assert.equal(
  digest === 'e9634d9827dc4bbab97f97b5a8d042029a14ea9c91f1cf1477ded395b8e9178e',
  variant === 'before',
)
const data = []
for (let day = 0; data.length < 30; day++) {
  const date = new Date(Date.UTC(2026, 2, 27 - day))
  if ([0, 6].includes(date.getUTCDay())) continue
  if (date.toISOString().slice(0, 10) <= '2026-02-23' && date.toISOString().slice(0, 10) >= '2026-02-15')
    continue
  const i = data.length
  const open = 2500 + ((i * 11) % 83)
  data.push({
    date: date.toISOString().slice(0, 10),
    open: (open / 100).toFixed(2),
    high: ((open + 23) / 100).toFixed(2),
    low: ((open - 20) / 100).toFixed(2),
    last: ((open + ((i % 3) - 1) * 13) / 100).toFixed(2),
    volume: i === 3 ? null : i === 4 ? '0' : String(102 + i),
  })
}

async function observe({ data, order }) {
  const figure = document.querySelector('.online-figure')
  const plot = figure.querySelector('.online-plot')
  const label = figure.querySelector('figcaption')
  const svg = plot.querySelector('svg')
  const cursor = svg.querySelector(':scope > path')
  const band = svg.querySelector(':scope > rect')
  const bars = Array.from(svg.querySelectorAll('g'))
  const at = () => performance.now()
  const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve(at())))
  const close = (actual, expected) => Number.isFinite(actual) && Math.abs(actual - expected) < 1e-5
  const fail = part => {
    throw new Error('day cursor mismatch: ' + part)
  }
  const min = Math.min(...data.map(d => Number(d.low)))
  const max = Math.max(...data.map(d => Number(d.high)))
  const pad = (max - min) / 10
  const y = price => (170 * (max + pad - Number(price))) / (max - min + 2 * pad)
  const x = i => (800 * (29.5 - i)) / 30
  const check = i => {
    const { date, open, high, low, last, volume } = data[i]
    const lots = volume ?? '—'
    const cross = cursor.getAttribute('d').split(' ')
    if (plot.getAttribute('aria-valuenow') !== String(30 - i)) fail('position')
    if (
      plot.getAttribute('aria-valuetext') !==
      date +
        '，开 ' +
        open +
        '，高 ' +
        high +
        '，低 ' +
        low +
        '，最新 ' +
        last +
        '，成交量 ' +
        lots +
        ' 手'
    )
      fail('description')
    const caption = [
      date,
      '开 ' + open,
      '高 ' + high,
      '低 ' + low,
      (i ? '收 ' : '最新 ') + last,
      '量 ' + lots + ' 手',
    ]
    if (
      label.children.length !== caption.length ||
      caption.some((text, n) => label.children[n].textContent !== text)
    )
      fail('values')
    if (
      !close(Number(cross[1]), x(i)) ||
      !close(Number(cross[7]), y(last)) ||
      !close(Number(band.getAttribute('x')), (800 * (29 - i)) / 30)
    )
      fail('crosshair')
  }
  const checkSeries = () => {
    if (bars.length !== 30 || svg.querySelectorAll('g').length !== 30) fail('series')
    bars.forEach((bar, i) => {
      const row = data[i]
      const line = bar.querySelector('line')
      const [body, vol] = bar.querySelectorAll('rect')
      if (
        !bar.isConnected ||
        !close(Number(line.getAttribute('x1')), x(i)) ||
        !close(Number(line.getAttribute('y1')), y(row.high)) ||
        !close(Number(line.getAttribute('y2')), y(row.low)) ||
        !close(Number(body.getAttribute('y')), Math.min(y(row.open), y(row.last))) ||
        !close(Number(body.getAttribute('height')), Math.max(1, Math.abs(y(row.open) - y(row.last))))
      )
        fail('candle')
      if (!close(vol ? Number(vol.getAttribute('height')) : 0, (48 * Number(row.volume)) / 131))
        fail('volume')
    })
  }
  await document.fonts.ready
  plot.scrollIntoView({ block: 'center' })
  plot.focus({ preventScroll: true })
  await frame()
  checkSeries()
  check(0)
  const bounds = plot.getBoundingClientRect()
  if (bounds.width < 100) fail('width')
  const samples = { key: [], pointer: [] }
  async function step(mode, i, left, collect) {
    const event =
      mode === 'key'
        ? new KeyboardEvent('keydown', {
            bubbles: true,
            cancelable: true,
            key: left ? 'ArrowLeft' : 'ArrowRight',
          })
        : new PointerEvent('pointermove', {
            bubbles: true,
            clientX: bounds.right - (bounds.width * (i + 0.5)) / 30,
            clientY: bounds.top + bounds.height / 2,
            pointerType: 'mouse',
          })
    let start
    const ready = await new Promise((resolve, reject) => {
      const stop = setTimeout(() => {
        observer.disconnect()
        reject(new Error('cursor stalled'))
      }, 2500)
      const observer = new MutationObserver(() => {
        if (plot.getAttribute('aria-valuenow') !== String(30 - i)) return
        const confirmed = at()
        observer.disconnect()
        clearTimeout(stop)
        resolve(confirmed)
      })
      observer.observe(plot, { attributes: true, attributeFilter: ['aria-valuenow'] })
      start = at()
      plot.dispatchEvent(event)
    })
    check(i)
    const next = await frame()
    if (collect)
      samples[mode].push([Math.round((ready - start) * 1000), Math.round((next - start) * 1000)])
  }
  async function sweep(mode, collect) {
    for (let i = 1; i < 30; i++) await step(mode, i, true, collect)
    for (let i = 28; i >= 0; i--) await step(mode, i, false, collect)
  }
  for (const mode of order) await sweep(mode, false)
  for (const mode of order) {
    await frame()
    await sweep(mode, true)
    await sweep(mode, true)
  }
  checkSeries()
  check(0)
  return samples
}

const temporary = await mkdtemp(join(tmpdir(), 'cursor-only-'))
try {
  const { app, page, close } = await launch(temporary)
  try {
    await resize(app, page, 1440, 900)
    await app.evaluate(({ session }, rows) => {
      const quotes = session.fromPartition('guanchao-quotes', { cache: false })
      const seen = []
      globalThis.cursorRequests = seen
      quotes.fetch = async url => {
        seen.push(String(url))
        return Response.json({ ok: true, endpoint: 'quote', data: rows })
      }
    }, data)
    await page.getByRole('heading', { name: '从第一只自选股开始' }).waitFor()
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    await page.getByLabel('沪深股票代码').fill('600666')
    await page.getByRole('button', { name: '查询行情', exact: true }).click()
    await page.locator('.online-plot').waitFor()
    const order = pair % 2 ? ['key', 'pointer'] : ['pointer', 'key']
    const samples = await page.evaluate(observe, { data, order })
    const seen = await app.evaluate(() => globalThis.cursorRequests)
    assert.deepEqual(seen, ['https://api.ashareapi.com/v1/quote?code=sh600666'])
    for (const mode of order) assert.equal(samples[mode].length, 116)
    console.log(JSON.stringify({ variant, pair, digest, order, requests: seen.length, samples }))
  } finally {
    await close()
  }
} finally {
  await rm(temporary, { recursive: true, force: true })
}
