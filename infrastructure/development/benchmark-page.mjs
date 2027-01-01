import { compile } from './offline-compile.mjs'

const asset = 'tests/performance/benchmark-page'
const root = 'apps/desktop/renderer/pilot/'
await compile({
  file: 'docs/evidence/p2/benchmark.html',
  asset,
  name: 'StockCloudReview',
  stylesheet: root + 'benchmark.css',
  allowed: [
    asset + '.ts',
    'docs/evidence/p2/benchmark.json',
    ...['benchmark', 'benchmarkView', 'benchmarkPanel', 'benchmarkInput', 'quarterElements'].map(
      name => root + name + '.ts',
    ),
  ],
})
