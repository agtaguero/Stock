// Opt-in only. Drive the installed UI with the two fixed synthetic documents.
// Never discover services, start a model, accept a URL or inherit the user's profile.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { launch, resize } from '../e2e/fixture.ts'

const [permit, engine, size, port] = process.argv.slice(2)
if (
  !process.env.GUANCHAO_APP ||
  process.argv.length !== 6 ||
  permit !== '--run-local' ||
  !['llamacpp', 'ollama'].includes(engine) ||
  !['06', '17'].includes(size) ||
  !/^[1-9][0-9]{3,4}$/.test(port ?? '') ||
  Number(port) < 1024 ||
  Number(port) > 65535
) {
  throw new Error('Set GUANCHAO_APP and pass --run-local llamacpp|ollama 06|17 PORT')
}
const name = (size === '06' ? 'stock-local' : 'stock-17') + (engine === 'ollama' ? ':latest' : '')
const dir = await mkdtemp(join(tmpdir(), 'gc-installed-model-'))
const attempt = async () => {
  const { app, page, close } = await launch(dir)
  const option = name => page.getByRole('radio', { name, exact: true })
  const state = () => page.evaluate(() => window.guanchao.status())
  const results = []
  try {
    await resize(app, page, 1440, 900)
    await page.getByRole('button', { name: '导入本机日线' }).click()
    const start = await state()
    assert.equal(start.location, 'local')
    assert.ok(!start.ai && !start.trading && !start.busy)
    await option('模型核验').click()
    await option(engine === 'llamacpp' ? 'llama.cpp' : 'Ollama').click()
    await page.getByLabel('本机端口').fill(port)
    await page.getByLabel('本机模型名').fill(name)
    const panel = page.locator('.probe-panel')
    const result = panel.locator('.probe-result')
    const run = panel.getByRole('button', { name: '核验两版财报' })
    for (const [mode, title] of [
      ['extract', '抄录金额'],
      ['locate', '定位原文'],
      ['aliases', '全称辨认'],
    ]) {
      await option(title).click()
      await expect(result).toHaveCount(0)
      await expect(run).toBeEnabled()
      const began = performance.now()
      await run.click()
      await expect(result.or(panel.getByRole('alert')).first()).toBeVisible({ timeout: 65000 })
      const elapsed_ms = Math.round(performance.now() - began)
      if (!(await result.isVisible())) {
        results.push({ mode, ok: false, elapsed_ms })
        continue
      }
      const locate = mode === 'locate'
      const aliases = mode === 'aliases'
      await expect(result).toContainText(
        aliases ? '两版全称辨认正确' : locate ? '两版原文定位正确' : '两版金额核对一致',
      )
      await expect(result).toContainText(name)
      const receipts = result.locator('.probe-row')
      await expect(receipts).toHaveCount(2)
      for (const [i, label, value] of [
        [0, aliases ? '初次披露 · R3' : locate ? '初次披露 · R2' : '初次披露', '1,234.00 元'],
        [1, aliases ? '更正披露 · R1' : locate ? '更正披露 · R4' : '更正披露', '1,056.00 元'],
      ]) {
        await expect(receipts.nth(i)).toContainText(label)
        await expect(receipts.nth(i).locator('b')).toHaveText(value)
        if (aliases)
          await expect(receipts.nth(i).locator('.probe-field')).toHaveText(
            '本期归属于母公司股东的净利润',
          )
      }
      results.push({ mode, ok: true, elapsed_ms })
    }
    const end = await state()
    assert.equal(start.instance, end.instance)
    assert.ok(!end.ai && !end.trading && !end.busy)
    assert.deepEqual(await page.evaluate(() => window.guanchao.dailyEditions()), [])
    console.log(JSON.stringify({ engine, size, results, editions: 0 }))
    assert.ok(
      results.every(r => r.ok),
      'A manual probe failed. Inspect the service configuration or the rejected answer.',
    )
  } finally {
    await close()
  }
}
try {
  await attempt()
} finally {
  await rm(dir, { recursive: true, force: true })
}
