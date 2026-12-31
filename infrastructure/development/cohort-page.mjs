// Compile the personal comparison with only the two anonymous sample files,
// the bounded fixture calendar, the UI and the independent browser rules.
import { compile } from './offline-compile.mjs'

const asset = 'tests/performance/cohort-page'
await compile({
  file: 'docs/evidence/p2/cohort.html',
  asset,
  name: 'StockCohortReview',
  allowed: [
    asset + '.ts',
    'apps/desktop/renderer/pilot/cohortInput.ts',
    'apps/desktop/renderer/pilot/cohortLedger.ts',
    'tests/performance/fixtures/cohort-sessions.txt?raw',
    'docs/evidence/p2/cohort-plans.csv?raw',
    'docs/evidence/p2/cohort-prints.csv?raw',
  ],
})
