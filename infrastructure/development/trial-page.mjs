import { compile } from './offline-compile.mjs'
const asset = 'tests/performance/trial-page'
const root = 'apps/desktop/renderer/pilot/'
await compile({
  file: 'docs/evidence/p2/cloud-trial.html',
  asset,
  name: 'StockTrial',
  stylesheet: root + 'cloud-trial.css',
  allowed: [
    asset + '.ts',
    'docs/evidence/p2/cloud-trial.json',
    ...['cloudTrial', 'cloudTrialPanel', 'quarterElements'].map(n => root + n + '.ts'),
  ],
})
