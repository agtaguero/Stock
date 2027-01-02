// Manual, offline production renderer benchmark. See table-sort-desktop.md before use.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch, resize } from '../e2e/fixture.ts'

const [variant, value] = process.argv.slice(2)
const pair = Number(value)
const hashes = {
  a: '46cb1ec0463c38343caeef7ceb2656621f94ee6ed11219cf42d927e9e35a5999',
  b: 'ca8cbe178d592e9f4a0d228bcb240598219987b1be4df7365721a3734fc01eaf',
}
assert.ok(['a', 'b'].includes(variant) && !process.env.GUANCHAO_APP)
assert.ok(Number.isInteger(pair) && pair >= 0 && pair <= 8)
const digest = v => createHash('sha256').update(v).digest('hex')
const source = digest(await readFile('apps/desktop/renderer/quotes/sessionRows.ts'))
assert.equal(source, hashes[variant])

let seed = 20270102
function random() {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
  return seed
}

const prefixes = ['000', '002', '300', '600', '601', '603']
const list = Array.from({ length: 5500 }, (_, i) => {
  const code = prefixes[i % 6] + String(1 + Math.floor(i / 6)).padStart(3, '0')
  const symbol = code + (code.startsWith('6') ? '.SH' : '.SZ')
  const prior = 500 + (random() % 19701)
  const close = prior + Math.round((prior * ((random() % 1601) - 800)) / 10000)
  const amount = 20000 + (random() % 15000)
  return { symbol, prior, close, amount }
})
for (let i = list.length - 1; i > 0; i--) {
  const j = random() % (i + 1)
  ;[list[i], list[j]] = [list[j], list[i]]
}
const fmt = n => (n / 100).toFixed(2)
const csv = [
  'symbol,trade_date,open,high,low,close,pre_close,change,pct_chg,vol,amount',
  ...list.map(({ symbol, prior, close, amount }) =>
    [
      symbol,
      '20260327',
      fmt(prior),
      fmt(Math.max(prior, close)),
      fmt(Math.min(prior, close)),
      fmt(close),
      fmt(prior),
      '',
      '',
      12000,
      amount,
    ].join(','),
  ),
].join('\n')
const orders =
  pair % 2 ? ['gains', 'declines', 'amount', 'code'] : ['declines', 'gains', 'amount', 'code']
const top = {}
for (const k of orders) {
  top[k] = list
    .slice()
    .sort((x, y) => {
      const tie = x.symbol < y.symbol ? -1 : x.symbol > y.symbol ? 1 : 0
      if (k === 'code') return tie
      if (k === 'amount') return y.amount - x.amount || tie
      const difference = BigInt(x.close) * BigInt(y.prior) - BigInt(y.close) * BigInt(x.prior)
      return !difference ? tie : (difference > 0n ? 1 : -1) * (k === 'gains' ? -1 : 1)
    })
    .slice(0, 8)
    .map(x => x.symbol)
    .join('/')
}
assert.equal(new Set(Object.values(top)).size, 4)
async function exercise(select, { orders, top }) {
  const board = select.closest('[role=dialog]') || document
  const now = () => Math.round(performance.now() * 1000)
  const rows = () =>
    Array.from(board.querySelectorAll('button.table-row'), s =>
      s.firstElementChild.textContent.trim(),
    ).join('/')
  const next = () => new Promise(resolve => requestAnimationFrame(() => resolve(now())))
  const samples = []
  await document.fonts.ready
  await next()
  await next()
  if (select.value !== 'code' || rows() !== top.code) throw Error('Unexpected initial order')
  for (let round = 0; round < 14; round++) {
    const result = {}
    for (const key of orders) {
      await next()
      if (document.visibilityState !== 'visible' || select.value === key)
        throw Error('Hidden or unchanged')
      select.value = key
      const tick = new Event('change', { bubbles: true })
      const start = now()
      select.dispatchEvent(tick)
      const end = now()
      if (rows() !== top[key]) throw Error('Order mismatch ' + key)
      const frame = await next()
      if (select.value !== key || rows() !== top[key] || document.visibilityState !== 'visible')
        throw Error('Frame mismatch ' + key)
      result[key] = [end - start, frame - start]
    }
    if (round >= 2) samples.push(result)
  }
  return samples
}

const folder = await mkdtemp(join(tmpdir(), 'stock-table-'))
try {
  const { app, page, close } = await launch(folder)
  try {
    await app.evaluate(({ session }, csv) => {
      const isolated = session.fromPartition('guanchao-quotes', { cache: false })
      const file = '/daily_kline/date/20260327.csv'
      const link = 'https://money-tree-data.eyunzhu.com' + file + '?sample=fiction'
      globalThis.sortCalls = 0
      isolated.fetch = async request => {
        const n = ++globalThis.sortCalls
        if (n === 1 && String(request).split('?')[0] === 'https://money-tree.eyunzhu.com' + file)
          return Response.json({
            code: 0,
            data: { url: link, expires_at: Math.floor(Date.now() / 1000) + 60, expires_in: 60 },
          })
        if (n === 2 && String(request) === link) return new Response(csv)
        throw Error('Unexpected synthetic request')
      }
    }, csv)
    await resize(app, page, 1480, 1060)
    await page.getByRole('button', { name: /查看真实行情/ }).click()
    const panel = page.getByRole('dialog', { name: /沪深真实行情/ })
    await panel.getByRole('button', { name: '沪深收盘表', exact: true }).press('Enter')
    const table = page.getByRole('dialog', { name: '沪深收盘表', exact: true })
    await table.getByLabel('收盘日期').fill('2026-03-27')
    await table.getByRole('button', { name: '查询收盘表', exact: true }).press('Enter')
    await table.getByText('匹配 5500 / 5500 条', { exact: true }).waitFor()
    const target = table.getByLabel('排序', { exact: true })
    await target.focus()
    const samples = await target.evaluate(exercise, { orders, top })
    const calls = await app.evaluate(() => globalThis.sortCalls)
    assert.equal(calls, 2)
    assert.equal(samples.length, 12)
    const electron = await app.evaluate(() => process.versions.electron)
    console.log(
      JSON.stringify({ variant, pair, electron, source, input: digest(csv), calls, orders, samples }),
    )
  } finally {
    await close()
  }
} finally {
  await rm(folder, { force: true, recursive: true })
}
