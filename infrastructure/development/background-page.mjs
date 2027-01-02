import { compile } from './offline-compile.mjs'

const asset = 'tests/performance/background-page'
const root = 'apps/desktop/renderer/pilot/'
await compile({
  file: 'docs/evidence/p2/background.html',
  asset,
  name: 'StockBackgroundReview',
  stylesheet: root + 'background.css',
  allowed: [
    asset + '.ts',
    'docs/evidence/p2/inbox-order.json',
    ...[
      'backgroundPanel',
      'backgroundPair',
      'backgroundPairView',
      'backgroundRetry',
      'backgroundRetryView',
      'backgroundSeconds',
      'backgroundSecondsView',
      'backgroundInbox',
      'backgroundInboxView',
      'backgroundLedger',
      'backgroundOrder',
      'backgroundOrderView',
      'printTiming',
      'quarterElements',
    ].map(name => root + name + '.ts'),
  ],
})
