import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'
export default defineConfig({
  resolve: {
    alias: Object.fromEntries(
      ['contracts', 'client', 'ui', 'charts'].map(n => ['@stock/' + n, resolve('packages', n)]),
    ),
  },
  test: {
    include: ['**/*.test.{ts,tsx}'],
    exclude: ['**/node_modules/**', 'dist/**', 'out/**', 'release/**'],
  },
})
