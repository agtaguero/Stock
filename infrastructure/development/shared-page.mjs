import { compile } from './offline-compile.mjs'

const asset = 'tests/performance/shared-page'
const root = 'apps/desktop/renderer/pilot/'
await compile({
  file: 'docs/evidence/p2/shared-book.html',
  asset,
  name: 'StockSharedReview',
  stylesheet: root + 'shared-book.css',
  allowed: [
    asset + '.ts',
    'docs/evidence/p2/shared-input.json',
    ...['sharedPanel', 'sharedBook', 'quarterElements', 'cohortLedger'].map(name => root + name + '.ts'),
  ],
})
