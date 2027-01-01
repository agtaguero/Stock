import { compile } from './offline-compile.mjs'

const asset = 'tests/performance/year-page'
const root = 'apps/desktop/renderer/'
await compile({
  file: 'docs/evidence/p2/year-review.html',
  asset,
  name: 'StockYearReview',
  stylesheet: root + 'pilot/year-review.css',
  allowed: [
    asset + '.ts',
    'packages/contracts/online.ts',
    ...['Q01', 'Q02', 'Q03', 'REF'].map(key => 'docs/evidence/p2/year-' + key + '.csv?raw'),
    ...['yearReview', 'yearPanel', 'yearExample', 'yearGaps', 'yearGapsPanel', 'quarterElements'].map(
      name => root + 'pilot/' + name + '.ts',
    ),
    ...['barFile', 'dailyRows'].map(name => root + 'quotes/' + name + '.ts'),
  ],
})
