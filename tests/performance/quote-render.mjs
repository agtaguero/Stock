// No outside requests. Switch panes for synthetic OHLC data, optionally
// alongside the installed, offline TEST-only llama.cpp extraction probe.
import { strict as assert } from 'node:assert'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch, resize } from '../e2e/fixture.ts'
import { intercept, requests } from '../e2e/quote-fixture.ts'

const iterations = Number(process.argv[2] ?? 60)
const flags = new Set(process.argv.slice(3))
const local = flags.delete('--run-local-llama')
const blur = flags.delete('--blur')
const plain = flags.delete('--plain')
assert.ok(!flags.size && !(blur && plain))
assert.ok(Number.isInteger(iterations) && iterations >= 5 && iterations <= 500)
const profile = await mkdtemp(join(tmpdir(), 'gc-synthetic-'))
const { app, page, close } = await launch(profile)
try {
  await resize(app, page, 1440, 900)
  await intercept(app)
  await page.getByRole('button', { name: /查看真实行情/ }).click()
  await page.getByLabel('沪深股票代码').fill('600666')
  await page.getByRole('button', { name: '查询行情' }).click()
  await page.getByTestId('online-price').waitFor()
  if (blur || plain) {
    const css = blur ? 'blur(4px)' : 'none'
    await page.addStyleTag({
      content: '.online-sheet::backdrop {backdrop-filter:' + css + ' !important;}',
    })
  }
  const backdrop = await page
    .locator('.online-sheet')
    .evaluate(el => getComputedStyle(el, '::backdrop').backdropFilter)
  if (blur || plain) assert.equal(backdrop, blur ? 'blur(4px)' : 'none')
  const version = await page.evaluate(async () => (await window.guanchao.status()).version)
  const values = await page.evaluate(
    async ({ iterations, local }) => {
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
      const intervals = []
      let previous
      const table = []
      const chart = []
      const buttons = document.querySelectorAll('.online-chart-head [role=radio]')
      const toggle = async (index, samples) => {
        await frame()
        if (samples) {
          const tick = performance.now()
          if (previous !== undefined) intervals.push(+(tick - previous).toFixed(3))
          previous = tick
        }
        const target = index === 1 ? '.online-table tbody tr' : '.online-plot svg g'
        await new Promise((resolve, reject) => {
          const observer = new MutationObserver(() => {
            if (!document.querySelector(target)) return
            const end = performance.now()
            observer.disconnect()
            if (document.querySelectorAll(target).length !== 30) return reject(Error('missing bars'))
            if (samples) samples.push(+(end - start).toFixed(3))
            resolve()
          })
          observer.observe(document.querySelector('.online-result'), { childList: true, subtree: true })
          const start = performance.now()
          buttons[index].click()
        })
      }
      const pair = async collect => {
        await toggle(1, collect ? table : null)
        await toggle(0, collect ? chart : null)
      }
      await document.fonts.ready
      for (let i = 0; i < 5; i++) await pair(false)
      const start = performance.now()
      const check = async () => {
        if (!local) return null
        const response = await window.guanchao.localProbe({
          mode: 'extract',
          protocol: 'llamacpp',
          model: 'stock-local',
          port: 18090,
          enabled: true,
        })
        const [a, b] = response.receipts
        if (
          response.receipts.length !== 2 ||
          a.value_fen !== 123400 ||
          b.value_fen !== 105600 ||
          a.unit !== '分' ||
          b.unit !== '分'
        )
          throw Error('wrong synthetic extraction')
        return Math.round(performance.now() - start)
      }
      const worker = check()
      for (let i = 0; i < iterations; i++) await pair(true)
      const elapsedMs = Math.round(performance.now() - start)
      return { table, chart, intervals, elapsedMs, modelMs: await worker }
    },
    { iterations, local },
  )
  assert.deepEqual(await requests(app), ['https://api.ashareapi.com/v1/quote?code=sh600666'])
  assert.equal(values.table.length, iterations)
  assert.equal(values.chart.length, iterations)
  assert.equal(values.intervals.length, iterations * 2 - 1)
  console.log(JSON.stringify({ version, iterations, backdrop, ...values }))
} finally {
  await close()
  await rm(profile, { recursive: true, force: true })
}
