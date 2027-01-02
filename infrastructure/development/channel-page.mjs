import { compile } from './offline-compile.mjs'

const asset = 'tests/performance/channel-page'
const root = 'apps/desktop/renderer/pilot/'
await compile({
  file: 'docs/evidence/p2/channel-paths.html',
  asset,
  name: 'StockChannelPaths',
  stylesheet: root + 'channel.css',
  allowed: [
    asset + '.ts',
    'tests/performance/fixtures/cohort-sessions.txt?raw',
    'tests/performance/fixtures/channel-plans.csv?raw',
    'tests/performance/fixtures/channel-prints.csv?raw',
    'docs/evidence/p2/cohort-plans.csv?raw',
    'docs/evidence/p2/cohort-views.csv?raw',
    'docs/evidence/p2/cohort-actions.csv?raw',
    'docs/evidence/p2/cohort-prints.csv?raw',
    ...[
      'channelPaths',
      'channelView',
      'delayAmounts',
      'delayAmountsPanel',
      'channelPanel',
      'channelNotes',
      'viewClock',
      'viewClockPanel',
      'channelRead',
      'channelReadView',
      'personalActions',
      'personalInput',
      'personalPanel',
      'personalEditor',
      'personalFills',
      'personalFillEditor',
      'cohortInput',
      'cohortLedger',
      'quarterElements',
    ].map(name => root + name + '.ts'),
  ],
})
