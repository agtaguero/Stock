import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests/e2e',
  workers: 1,
  fullyParallel: false,
  timeout: 75_000,
  expect: { timeout: 10_000 },
  retries: 0,
  reporter: 'list',
  use: { trace: 'off', screenshot: 'off' },
})
