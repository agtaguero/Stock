// Build the same calculator and presentation as the lazy desktop tab.
import { compile } from './offline-compile.mjs'

const asset = 'tests/performance/quarter-page'
const root = 'apps/desktop/renderer/pilot/'
await compile({
  file: 'docs/evidence/p2/quarter.html',
  asset,
  name: 'StockQuarterReview',
  stylesheet: root + 'quarter.css',
  allowed: [
    asset + '.ts',
    'packages/contracts/online.ts',
    ...[
      'quarterPanel',
      'quarterCap',
      'quarterCheck',
      'quarterInput',
      'quarterLedger',
      'quarterSample',
      'quarterElements',
      'quarterResults',
      'quarterPlot',
      'projectLedger',
      'cohortLedger',
    ].map(name => root + name + '.ts'),
  ],
})
