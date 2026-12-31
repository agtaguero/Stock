// Compare two installed builds in neighboring pairs on one isolated display.
// The two roots persist independently. A new session always gets a new process.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { expect } from '@playwright/test'
import { launch } from '../e2e/fixture.ts'

const [a, b, count = '100', mode = 'standard'] = process.argv.slice(2)
assert.ok(['standard', 'observe', 'frame'].includes(mode))
const pairs = Number(count)
assert.ok(a && b && isAbsolute(a) && isAbsolute(b) && a !== b)
assert.ok(Number.isInteger(pairs) && pairs >= 4 && pairs <= 1000 && pairs % 4 === 0)
const root = await mkdtemp(join(tmpdir(), 'stock-paired-'))
const emit = row => console.log(JSON.stringify(row))
const now = () => Math.round(performance.now() * 1000)

async function measure(arm, pair) {
  process.env.GUANCHAO_APP = arm === 'a' ? a : b
  const start = now()
  const { page, close } = await launch(join(root, arm))
  const loaded = now()
  try {
    // Time both confirmations from the driver clock. Neither changes the released app.
    const frame =
      mode === 'standard'
        ? null
        : page
            .waitForFunction(
              () => {
                const title = document.querySelector('.empty-copy h1')
                if (!title || title.textContent !== '从第一只自选股开始') return false
                const box = title.getBoundingClientRect()
                return (
                  box.width > 0 && box.height > 0 && getComputedStyle(title).visibility === 'visible'
                )
              },
              undefined,
              { polling: 'raf' },
            )
            .then(() => now())
    const locator =
      mode === 'frame'
        ? null
        : page
            .getByText('从第一只自选股开始')
            .waitFor({ state: 'visible' })
            .then(() => now())
    const [frameTime, locatorTime] = await Promise.all([frame, locator])
    const visible = locatorTime ?? frameTime
    const resume = now()
    await page.keyboard.press('Control+k')
    await page.getByRole('combobox').fill('澄远')
    await expect(page.locator('#search-row-0')).toContainText('DEMO01')
    const matched = now()
    await page.keyboard.press('Escape')
    const health = await page.evaluate(() => window.guanchao.status())
    assert.ok(!health.trading && !health.ai && !health.busy && health.subscriptions === 0)
    if (mode === 'frame') await expect(page.getByText('从第一只自选股开始')).toBeVisible()
    return {
      pair,
      arm,
      load_us: loaded - start,
      welcome_us: visible - loaded,
      search_us: matched - visible,
      total_us: matched - start,
      ...(frameTime === null
        ? {}
        : {
            frame_us: frameTime - loaded,
            resume_us: resume - loaded,
          }),
    }
  } finally {
    await close()
  }
}
try {
  emit({ kind: 'start', pairs, ...(mode === 'standard' ? {} : { mode }) })
  for (let pair = 0; pair <= pairs; pair++) {
    // Treat initialization separately. Four measured pairs make one balanced block.
    const order = pair === 0 ? 'ab' : ['ab', 'ba', 'ba', 'ab'][(pair - 1) % 4]
    for (const arm of order) {
      try {
        emit({ kind: pair ? 'launch' : 'init', ...(await measure(arm, pair)) })
      } catch (e) {
        emit({ kind: 'failed', pair, arm })
        throw e
      }
    }
  }
  emit({ kind: 'end', pairs })
} finally {
  await rm(root, { force: true, recursive: true })
}
