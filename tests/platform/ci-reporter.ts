// Only the synthetic Playwright suite opts in. No selectors, assertion arguments,
// DOM text, pixel buffers, network traces or exception strings leave the runner.
import type { Page, TestInfo } from '@playwright/test'
import type { Reporter, TestCase, TestResult, TestStep } from '@playwright/test/reporter'
import { writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'

const viewport = z.int().min(1).max(16384)
const position = z.int().min(0).max(16384)
const line = z.int().min(1).max(100000)
const elapsed = z.int().min(0).max(3600000)
const layout = z.strictObject({
  width: viewport,
  height: viewport,
  focused: z.boolean(),
  busy: z.boolean(),
  dialogs: z.int().min(0).max(100),
  boxes: z
    .array(
      z.tuple([
        z.enum(['focus', 'dialog', 'input', 'active', 'button']),
        position,
        position,
        viewport,
        viewport,
      ]),
    )
    .max(160),
})
const verbs = ['click', 'press', 'fill', 'select', 'check', 'focus', 'wait', 'scroll'] as const
const actions = [
  ...verbs,
  'toBeFocused',
  'toHaveValue',
  'toBeVisible',
  'toHaveCount',
  'toHaveText',
  'toContainText',
  'toHaveAttribute',
  'expect',
  'api',
] as const

export const evidence = z.strictObject({
  file: z.string().regex(/^[a-z][a-z0-9-]{0,48}\.spec\.ts$/),
  line,
  session: z.enum(['x11', 'weston', 'mutter', 'samples', 'local']),
  status: z.enum(['failed', 'timedOut', 'interrupted']),
  repeat: z.int().min(1).max(100),
  durationMs: elapsed,
  steps: z
    .array(
      z.strictObject({
        action: z.enum(actions),
        line: line.nullable(),
        durationMs: elapsed.nullable(),
        failed: z.boolean(),
      }),
    )
    .max(20),
  layout: layout.nullable(),
})

const attachment = 'guanchao-layout'

// The fixture closes Electron in finally, before Playwright knows the test result.
// Hold a bounded geometry sample in memory. Only the first failure is persisted.
export async function rememberLayout(page: Page, info: TestInfo) {
  if (page.isClosed()) return
  try {
    const sample = await Promise.race([
      delay(450, undefined, { ref: false }),
      page.evaluate(() => {
        const dialogs = document.querySelectorAll('dialog[open],[role=dialog]')
        const controls = document.querySelectorAll(
          'input,textarea,select,button,summary,[role=radio],[role=tab],[role=switch]',
        )
        const focus = document.activeElement
        const unique = new Set([focus, ...dialogs, ...controls])
        const boxes = []
        for (const el of unique) {
          if (!el || el === document.body || el === document.documentElement) continue
          const r = el.getBoundingClientRect()
          const x = Math.max(0, Math.round(r.left))
          const y = Math.max(0, Math.round(r.top))
          const w = Math.min(innerWidth, Math.round(r.right)) - x
          const h = Math.min(innerHeight, Math.round(r.bottom)) - y
          if (w <= 0 || h <= 0) continue
          const kind =
            el === focus
              ? 'focus'
              : el.matches('dialog,[role=dialog]')
                ? 'dialog'
                : el.matches('input,textarea,select')
                  ? 'input'
                  : el.matches('[aria-checked=true],[aria-selected=true],[aria-pressed=true]')
                    ? 'active'
                    : 'button'
          boxes.push([kind, x, y, w, h])
          if (boxes.length === 160) break
        }
        return {
          width: innerWidth,
          height: innerHeight,
          focused: document.hasFocus(),
          busy: !!document.querySelector('[aria-busy=true]'),
          dialogs: dialogs.length,
          boxes,
        }
      }),
    ])
    const parsed = layout.safeParse(sample)
    if (parsed.success) {
      info.attachments.push({
        name: attachment,
        contentType: 'application/json',
        body: Buffer.from(JSON.stringify(parsed.data)),
      })
    }
  } catch {
    // A crashed or closing window must not interfere with the real failure.
  }
}

function operation(step: TestStep) {
  const title = step.title
  if (step.category === 'expect') {
    return actions.find(a => a.startsWith('to') && title.includes(a)) ?? 'expect'
  }
  const verb = title.replace(/^(locator|page|keyboard|mouse)\./, '').toLowerCase()
  return verbs.find(a => verb.startsWith(a)) ?? 'api'
}

export function failure(test: TestCase, result: TestResult, session: string) {
  const file = basename(test.location.file)
  const path: TestStep[] = []
  function visit(steps: TestStep[]) {
    for (const step of steps) {
      if (step.category === 'expect' || step.category === 'pw:api') path.push(step)
      visit(step.steps)
    }
  }
  visit(result.steps)
  const error = path.findIndex(step => step.error)
  const steps = (error < 0 ? path : path.slice(0, error + 1)).slice(-20)
  const snapshot = result.attachments.findLast(a => a.name === attachment)?.body
  return evidence.parse({
    file,
    line: test.location.line,
    session,
    status: result.status,
    repeat: test.repeatEachIndex + 1,
    durationMs: result.duration,
    steps: steps.map(step => ({
      action: operation(step),
      line: step.location?.file === test.location.file ? step.location.line : null,
      durationMs: step.duration < 0 ? null : step.duration,
      failed: !!step.error,
    })),
    layout: snapshot ? JSON.parse(snapshot.toString()) : null,
  })
}

export default class FailureReporter implements Reporter {
  private saved = false
  onTestEnd(test: TestCase, result: TestResult) {
    if (this.saved || result.status === 'passed' || result.status === 'skipped') return
    try {
      const record = failure(test, result, process.env.STOCK_CI_E2E!)
      const target = join(test.parent.project()!.outputDir, 'ci-failure.json')
      writeFileSync(target, JSON.stringify(record), { flag: 'wx', mode: 0o600 })
      this.saved = true
    } catch {
      console.warn('未能生成脱敏桌面记录，保留原始测试结果。')
    }
  }
}
