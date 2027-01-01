import { compile } from './offline-compile.mjs'

const asset = 'tests/performance/tied-page'
const root = 'apps/desktop/renderer/pilot/'
await compile({
  file: 'docs/evidence/p2/tied-sample.html',
  asset,
  name: 'StockTiedSample',
  stylesheet: root + 'tied-sample.css',
  allowed: [
    asset + '.ts',
    'docs/evidence/p2/tied-sample.json',
    ...['tiedSample', 'tiedView', 'tiedPanel', 'tiedInput', 'quarterElements'].map(
      name => root + name + '.ts',
    ),
  ],
})
