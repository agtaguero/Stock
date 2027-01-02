import { spawnSync } from 'node:child_process'
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  rmSync,
  existsSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { TestCase, TestResult } from '@playwright/test/reporter'
import FailureReporter, { evidence, failure } from './ci-reporter'

const secret = 'never-serialize-this'
const location = { file: '/work/tests/e2e/quotes.spec.ts', line: 45, column: 2 }
const layout = {
  width: 800,
  height: 600,
  focused: true,
  busy: false,
  dialogs: 1,
  boxes: [['focus', 22, 20, 150, 32]],
}
const result = {
  status: 'failed',
  duration: 1200,
  error: { message: secret },
  steps: [
    ...Array.from({ length: 30 }, () => ({
      category: 'pw:api',
      title: 'Fill ' + secret,
      params: { value: secret },
      steps: [],
      location,
      duration: 2,
    })),
    {
      category: 'expect',
      title: 'Expect "toHaveValue" ' + secret,
      steps: [],
      location,
      error: { message: secret },
      duration: 300,
    },
    { category: 'pw:api', title: 'Close', steps: [], duration: 100 },
  ],
  attachments: [
    { name: 'other', body: Buffer.from(secret) },
    { name: 'guanchao-layout', body: Buffer.from(JSON.stringify(layout)) },
  ],
} as unknown as TestResult
let root: string
const item = {
  location,
  title: secret,
  repeatEachIndex: 0,
  parent: { project: () => ({ outputDir: join(root, 'test-results') }) },
} as unknown as TestCase

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ci-reporter-'))
  mkdirSync(join(root, 'test-results'))
  mkdirSync(join(root, 'tests/e2e'), { recursive: true })
  writeFileSync(join(root, 'tests/e2e/quotes.spec.ts'), '')
  vi.stubEnv('STOCK_CI_E2E', 'x11')
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

test('keeps the first failure, cuts off cleanup and drops all free text', () => {
  const reporter = new FailureReporter()
  const filename = join(root, 'test-results/ci-failure.json')
  reporter.onTestEnd(item, { ...result, status: 'passed' })
  expect(existsSync(filename)).toBe(false)
  reporter.onTestEnd(item, result)
  reporter.onTestEnd({ ...item, repeatEachIndex: 1 } as TestCase, { ...result, status: 'timedOut' })
  const data = readFileSync(filename, 'utf8')
  expect(data).not.toContain(secret)
  const row = evidence.parse(JSON.parse(data))
  expect(row).toMatchObject({ repeat: 1, status: 'failed', layout, session: 'x11' })
  expect(row.steps).toHaveLength(20)
  expect(row.steps[0].action).toBe('fill')
  expect(row.steps.at(-1)).toEqual({ action: 'toHaveValue', line: 45, durationMs: 300, failed: true })
  expect(failure(item, { ...result, attachments: [] }, 'weston').layout).toBeNull()
})

function collect(vm = false) {
  const env = {
    GITHUB_OUTPUT: join(root, 'output'),
    GITHUB_STEP_SUMMARY: join(root, 'summary'),
    STOCK_JAMMY_VM: String(vm),
    RUNNER_TEMP: root,
    PATH: root,
  }
  return spawnSync(
    process.execPath,
    ['--no-warnings', resolve('tests/platform/ci-evidence.mjs'), 'export'],
    { cwd: root, env, encoding: 'utf8', timeout: 6000 },
  )
}

test.each([false, true])('exports only two validated files, guest=%s', vm => {
  const record = failure(item, result, 'mutter')
  const json = JSON.stringify(record)
  // The guest test has no system commands on PATH and no real privilege escalation.
  if (vm)
    writeFileSync(
      join(root, 'sudo'),
      `#!/bin/sh
[ "$*" = "lxc exec stock-jammy -- sudo -n -H -u ubuntu head -c 32769 /home/ubuntu/stock/test-results/ci-failure.json" ] || exit 3
printf '%s' '${json}'
`,
      { mode: 0o700 },
    )
  else writeFileSync(join(root, 'test-results/ci-failure.json'), json)
  writeFileSync(join(root, 'test-results/error-context.md'), secret)
  const child = collect(vm)
  expect(child.status).toBe(0)
  const dir = readFileSync(join(root, 'output'), 'utf8').trim().slice('folder='.length)
  expect(readdirSync(dir).sort()).toEqual(['failure.json', 'window.svg'])
  expect(JSON.parse(readFileSync(join(dir, 'failure.json'), 'utf8'))).toEqual(record)
  expect(readFileSync(join(dir, 'window.svg'), 'utf8')).toContain('x="22" y="20"')
  const summary = readFileSync(join(root, 'summary'), 'utf8')
  expect(summary).toContain('pnpm ci:repro tests/e2e/quotes.spec.ts:45 3')
  expect(summary).not.toContain(secret)
})

test('invalid or oversized records cannot be published', () => {
  const record = failure(item, result, 'mutter')
  for (const extra of [
    { file: '../quotes.spec.ts' },
    { session: secret },
    { layout: { ...layout, text: secret } },
    { steps: [{ action: 'fill', line: 1, durationMs: 3, failed: true, params: secret }] },
    { layout: { ...layout, boxes: [['focus', '<script>', 0, 1, 1]] } },
  ]) {
    expect(evidence.safeParse({ ...record, ...extra }).success).toBe(false)
  }
  writeFileSync(join(root, 'test-results/ci-failure.json'), JSON.stringify(record) + ' '.repeat(32768))
  expect(collect().status).not.toBe(0)
  expect(existsSync(join(root, 'output'))).toBe(false)
  expect(readFileSync(join(root, 'summary'), 'utf8')).not.toContain(secret)
})
