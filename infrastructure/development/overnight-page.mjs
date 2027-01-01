import { compile } from './offline-compile.mjs'

const asset = 'tests/performance/overnight-page'
const root = 'apps/desktop/renderer/pilot/'
await compile({
  file: 'docs/evidence/p2/overnight.html',
  asset,
  name: 'StockOvernight',
  stylesheet: root + 'overnight.css',
  allowed: [
    asset + '.ts',
    'docs/evidence/p2/shared-input.json',
    'docs/evidence/p2/overnight-input.json',
    ...['overnightPanel', 'overnight', 'sharedBook', 'quarterElements', 'cohortLedger'].map(
      name => root + name + '.ts',
    ),
  ],
})
