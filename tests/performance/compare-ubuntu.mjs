// Compare two verified deb trees one launch at a time, in a disposable Xvfb session.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { expect } from '@playwright/test'
import { launch } from '../e2e/fixture.ts'
import { inlineFixture } from './picker-probe.mjs'
import { inputRun } from './picker-run.mjs'

const [a, b, tag] = process.argv.slice(2)
assert.ok(a && b && isAbsolute(a) && isAbsolute(b) && a !== b)
assert.ok(tag === '1' || tag === '2')
assert.equal(process.env.GITHUB_REPOSITORY, 'agtaguero/Stock')
assert.equal(process.env.GITHUB_ACTIONS, 'true')
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted')
assert.notEqual(process.env.GUANCHAO_TEST_CONTAINER, '1')
assert.ok(process.env.DISPLAY && !process.env.WAYLAND_DISPLAY)
assert.equal(process.env.GUANCHAO_XVFB_COMPARISON, '1')
process.env.GUANCHAO_NATIVE_DISPLAY = process.env.DISPLAY
const patch = process.env.GUANCHAO_COMPARE_PATCH || '5'
assert.ok(patch === '5' || patch === '6')
const trial = Number(tag)
const now = () => Math.round(performance.now() * 1000)
const emit = x => console.log(JSON.stringify(x))
const lines = [
  'exchange,code,trade_date,open,high,low,close,pre_close,volume_shares,amount_yuan,adjustment',
]
for (let i = 0; i < 5000; i++) {
  for (const day of ['20251225', '20251226', '20251229', '20251230'])
    lines.push(['SZ', 300000 + i, day, 11, 13, 10, 12, 11, 360, 4200, 'raw'].join(','))
}
const first = lines.join('\n') + '\n'
const second = first.replaceAll(',10,12,11,360,', ',10,12.01,11,360,')
const sha = text => createHash('sha256').update(text).digest('hex')
assert.equal(sha(first), '5b6a9c3ba50c2f2dd522925dbd4e4472bcfb64b6ac4104ad75f8fbe9b86a0929')
assert.equal(sha(second), '8e6510cf6222a0b63a3f1cfd6419e33be9c2d94f5ca1317121f91d1df03728d8')

async function untilFirst(button) {
  // Record only timings and byte counts. Return each original promise unchanged
  // and remove the observer before examining the results or requesting page 1000.
  return button.evaluate(async el => {
    if (el.disabled || document.querySelector('[aria-label="整表核对结果"]'))
      throw Error('Unexpected state')
    const sizes = []
    let done
    const original = File.prototype.arrayBuffer
    const stamp = () => Math.round(performance.now() * 1000)
    const callback = () => new Promise(resolve => requestAnimationFrame(() => resolve(stamp())))
    const descriptor = Object.getOwnPropertyDescriptor(File.prototype, 'arrayBuffer')
    try {
      File.prototype.arrayBuffer = function (...args) {
        const read = original.apply(this, args)
        read.then(
          bytes => {
            sizes.push(bytes.byteLength)
            done = stamp()
          },
          () => {},
        )
        return read
      }
      const start = stamp()
      el.click()
      for (;;) {
        const frame = await callback()
        if (frame - start > 15_000_000) throw Error('No first page')
        const text = document.querySelector('[aria-label="整表核对结果"]')?.textContent
        if (!text?.includes('20,000 条待核') || !text.includes('300000.SZ')) continue
        if (!done || sizes.length !== 2) throw Error('Missing reads')
        return {
          read_us: done - start,
          after_us: frame - done,
          first_us: frame - start,
          sizes: sizes.sort((a, b) => a - b),
        }
      }
    } finally {
      if (descriptor) Object.defineProperty(File.prototype, 'arrayBuffer', descriptor)
      else delete File.prototype.arrayBuffer
    }
  })
}

const root = await mkdtemp(join(tmpdir(), 'stock-rows-'))
async function measure(mode, arm) {
  process.env.GUANCHAO_APP = arm === 'A' ? a : b
  const { app, page, close } = await launch(join(root, arm))
  let study
  try {
    await expect(page.getByText('从第一只自选股开始')).toBeVisible()
    study = await inputRun(app, page, mode)
    assert.equal(study.version, '1.0.0-alpha.1.p1.9.' + patch)
    await page.keyboard.press('Control+k')
    await page.getByRole('combobox').fill('整表核对')
    await page.getByText('本机日线导入与模型核验', { exact: true }).click()
    await expect(page.getByRole('radio', { name: '整表核对' })).toBeChecked()
    const run = page.getByRole('button', { name: '核对两份文件', exact: true })
    await expect(run).toBeDisabled()
    const select = mode === 'native' ? study.select : inlineFixture
    const start = now()
    await select(page.getByLabel('选择日线文件 A', { exact: true }), first)
    await select(page.getByLabel('选择日线文件 B', { exact: true }), second)
    await expect(run).toBeEnabled()
    const input_us = now() - start
    const { sizes, ...segments } = await untilFirst(run)
    assert.deepEqual(sizes, [first.length, second.length])
    const section = page.getByRole('region', { name: '整表核对结果' })
    await expect(section).toContainText('显示第 1 至 20 条')
    const last_us = await study.timed(
      section.getByRole('button', { name: '末页', exact: true }),
      '304999.SZ',
    )
    await expect(section).toContainText('显示第 19,981 至 20,000 条')
    await expect(section).toContainText('12.01 元')
    assert.deepEqual(await page.evaluate(() => window.guanchao.dailyEditions()), [])
    const health = await page.evaluate(() => window.guanchao.status())
    assert.ok(!health.trading && !health.ai && !health.busy && health.subscriptions === 0)
    return { input_us, ...segments, last_us, clicks: study.confirmations.slice() }
  } finally {
    try {
      await close()
    } finally {
      await study?.cleanup()
    }
  }
}

try {
  for (const mode of trial === 1 ? ['native', 'inline'] : ['inline', 'native']) {
    for (let pair = 0; pair <= 12; pair++) {
      for (const arm of [0, 1].includes(pair % 4) === (trial === 1) ? 'AB' : 'BA') {
        const id = [trial, mode, pair, arm]
        try {
          const sample = await measure(mode, arm)
          emit({ id, ...sample })
        } catch (e) {
          emit({ id, failed: true })
          throw e
        }
      }
    }
  }
} finally {
  await rm(root, { recursive: true, force: true })
}
