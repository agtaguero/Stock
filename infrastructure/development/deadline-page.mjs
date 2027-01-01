import { compile } from './offline-compile.mjs'
const asset = 'tests/performance/deadline-page'
const root = 'apps/desktop/renderer/pilot/'
await compile({
  file: 'docs/evidence/p2/team-deadline.html',
  asset,
  name: 'StockDeadline',
  stylesheet: root + 'deadline.css',
  allowed: [
    asset + '.ts',
    'docs/evidence/p2/team-deadline.json',
    ...['deadlineCases', 'deadlinePanel', 'quarterElements'].map(name => root + name + '.ts'),
  ],
})
