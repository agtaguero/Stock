// Compile the desktop timing rules and a separate touch UI. The output has
// no runtime modules, hosting requirement, linked assets or network requests.
import { compile } from './offline-compile.mjs'

const file = 'docs/evidence/p2/book.html'
const asset = 'tests/performance/book-page'
const allowed = [
  'packages/contracts/online.ts',
  asset + '.ts',
  ...['bookInput.ts', 'bookDelay.ts', 'book-template.csv?raw'].map(
    f => 'apps/desktop/renderer/quotes/' + f,
  ),
]
await compile({ file, asset, name: 'StockBookReview', allowed })
