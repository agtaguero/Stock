// Only the same local CSV reader and chart code as the desktop. No quote transport.
import { compile } from './offline-compile.mjs'

const asset = 'tests/performance/five-page'
const root = 'apps/desktop/renderer/quotes/'
await compile({
  file: 'docs/evidence/p19/five-minute.html',
  asset,
  name: 'StockFiveMinute',
  stylesheet: root + 'five.css',
  allowed: [
    asset + '.ts',
    'packages/contracts/online.ts',
    ...['barFile', 'fiveMinute', 'fiveChart', 'fiveExample', 'fivePanel'].map(m => root + m + '.ts'),
  ],
})
