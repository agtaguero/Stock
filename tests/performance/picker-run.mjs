// Linux-only scheduled fixture checks. Never point the native driver at a shared display.
import assert from 'node:assert/strict'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { expect } from '@playwright/test'

const execute = promisify(execFile)
const picker = fileURLToPath(new URL('native_picker.py', import.meta.url))

export async function inputRun(app, page, mode) {
  if (process.env.GUANCHAO_TEST_CONTAINER !== '1') {
    assert.equal(process.env.GITHUB_ACTIONS, 'true')
    assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted')
    assert.equal(process.env.GITHUB_REPOSITORY, 'agtaguero/Stock')
    assert.equal(process.env.GUANCHAO_XVFB_COMPARISON, '1')
  }
  assert.ok(process.env.GUANCHAO_APP && process.platform === 'linux')
  assert.ok(['inline', 'native'].includes(mode))
  const dirs = []
  const confirmations = []
  const info = await page.evaluate(() => window.guanchao.status())
  assert.equal(info.location, 'local')
  if (mode === 'native') {
    assert.ok(process.env.DISPLAY && process.env.GUANCHAO_NATIVE_DISPLAY === process.env.DISPLAY)
  }
  const select = async (input, source) => {
    const dir = await mkdtemp('/tmp/pilot19-file-')
    dirs.push(dir)
    const path = dir + '/fixture.csv'
    await writeFile(path, source, { mode: 0o600, flag: 'wx' })
    // Exercise the same buttons as the human flow, without setInputFiles interception.
    await input.evaluate(el => {
      if (el.disabled || el.value || !el.isConnected) throw Error('File input is not ready')
      delete el.dataset.received
      el.addEventListener(
        'change',
        event => {
          const file = el.files?.[0]
          el.dataset.received =
            event.isTrusted && file?.name === 'fixture.csv' ? String(file.size) : 'untrusted'
        },
        { once: true, capture: true },
      )
    })
    const button = input.locator('xpath=following-sibling::button[not(@class="link")][1]')
    await button.click({ noWaitAfter: true })
    const { stdout } = await execute('python3', [picker, String(app.process().pid), path], {
      timeout: 12000,
    }).catch(error => {
      // execFile exceptions include all parameters. Only retain a bounded reason.
      const reason = error.stderr?.match(/(?:TimeoutError|RuntimeError): [A-Za-z ]+$/m)?.[0]
      throw Error(reason ?? 'Native picker process did not complete')
    })
    assert.match(stdout, /^[12]\n$/)
    await expect(input).toHaveAttribute('data-received', String(Buffer.byteLength(source)))
    await expect(input).toHaveValue('')
    confirmations.push(Number(stdout.trim()))
  }
  async function cleanup() {
    for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
    confirmations.length = 0
  }
  // Same renderer clock on both sides, sampled at the first callback seeing the expected result.
  const timed = (button, marker) =>
    button.evaluate(
      (el, text) =>
        new Promise((resolve, reject) => {
          if (el.disabled) return reject(new Error('Disabled comparison'))
          const started = performance.now()
          el.click()
          const check = () => {
            const result = document.querySelector('[aria-label="整表核对结果"]')
            const now = performance.now()
            if (now - started > 15000) return reject(new Error('Comparison timeout'))
            if (result?.textContent.includes(text)) resolve(Math.round((now - started) * 1000))
            else requestAnimationFrame(check)
          }
          requestAnimationFrame(check)
        }),
      marker,
    )
  // Retain Playwright's normal pointer input. The clock starts at the trusted
  // event and stops only once the symbol, headline, chart and selection agree.
  const switchTo = async target => {
    const entry = page.getByTestId('watch-' + target)
    const handle = await entry.evaluateHandle((el, symbol) => {
      const name = el.getAttribute('aria-label')?.split(' ')[0]
      if (!name || el.getAttribute('aria-selected') === 'true') throw Error('Wrong switch origin')
      const timing = new Promise((resolve, reject) => {
        el.addEventListener(
          'click',
          event => {
            if (!event.isTrusted) return reject(Error('Untrusted switch'))
            const start = performance.now()
            const check = () => {
              const q = selector => document.querySelector(selector)
              const ms = performance.now() - start
              if (ms > 8000) return reject(Error('Switch timeout'))
              if (
                q('.desktop')?.dataset.symbol === symbol &&
                q('[data-testid=headline]')
                  ?.getAttribute('aria-label')
                  ?.startsWith(name + ' ') &&
                q('.financial-chart')
                  ?.getAttribute('aria-label')
                  ?.startsWith(name + ' ') &&
                q('.chart-body canvas:last-of-type')?.width > 0 &&
                el.getAttribute('aria-selected') === 'true'
              )
                resolve(Math.round(ms * 1000))
              else requestAnimationFrame(check)
            }
            requestAnimationFrame(check)
          },
          { capture: true, once: true },
        )
      })
      return { timing }
    }, target)
    try {
      await entry.click()
      return await handle.evaluate(({ timing }) => timing)
    } finally {
      await handle.dispose()
    }
  }
  const start = () =>
    page.evaluateHandle(() => {
      const view = document.querySelector('.desktop')
      const rows = []
      const observer = new MutationObserver(() => {
        const stamp = view.dataset.at
        if (view.dataset.symbol !== 'DEMO01' || !stamp?.startsWith('14:32:')) return
        requestAnimationFrame(() => {
          if (
            view.dataset.at !== stamp ||
            !document
              .querySelector('[data-testid="headline"]')
              ?.getAttribute('aria-label')
              ?.includes(stamp)
          )
            return
          if (rows.at(-1)?.[0] !== stamp) rows.push([stamp, Math.round(performance.now() * 1000)])
        })
      })
      observer.observe(view, { attributes: true, attributeFilter: ['data-at'] })
      return { rows, observer }
    })
  const stop = async handle => {
    const readings = await handle.evaluate(({ observer, rows }) => {
      observer.disconnect()
      return rows
    })
    await handle.dispose()
    assert.ok(readings.length > 0)
    return readings.map(([clock, us]) => [Number(clock.slice(-2)), us])
  }
  return { select, cleanup, confirmations, timed, start, stop, switchTo, version: info.version }
}
