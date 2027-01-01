// Load the same pure adapters as the manual check. This file does not fetch.
import { registerHooks } from 'node:module'
const alias = registerHooks({
  resolve(specifier, context, next) {
    const path = new Map([
      ['@stock/contracts', './activity-contracts.mjs'],
      ['./marketClose', '../../apps/desktop/main/marketClose.ts'],
      ['./stockSnapshot', '../../apps/desktop/main/stockSnapshot.ts'],
      ['./wmshare', '../../apps/desktop/main/wmshare.ts'],
      ['./minuteArchive', '../../apps/desktop/main/minuteArchive.ts'],
      ['./marketFactors', '../../apps/desktop/main/marketFactors.ts'],
      ['./marketTable', '../../apps/desktop/main/marketTable.ts'],
      ['./dayReference', '../../apps/desktop/main/dayReference.ts'],
      ['./online', '../../packages/contracts/online.ts'],
      ['./longHistory', '../../apps/desktop/renderer/quotes/longHistory.ts'],
      ['./ratioBreaks', '../../apps/desktop/renderer/quotes/ratioBreaks.ts'],
      ['./basis', '../../apps/desktop/renderer/quotes/basis.ts'],
    ]).get(specifier)
    if (path) return { url: new URL(path, import.meta.url).href, shortCircuit: true }
    return next(specifier, context)
  },
})
const { QuoteReader } = await import('../../apps/desktop/main/quotes.ts')
const { dayActivity } = await import('../../apps/desktop/renderer/quotes/dayActivity.ts')
const { amountScales } = await import('./amount-scales.ts')
const { pairedBasis } = await import('../../apps/desktop/renderer/quotes/pairedBasis.ts')
const { reviewReferences } = await import('../../apps/desktop/renderer/quotes/dayReferenceReview.ts')
alias.deregister()
if (
  typeof QuoteReader !== 'function' ||
  typeof dayActivity !== 'function' ||
  typeof QuoteReader.prototype.marketFactors !== 'function'
)
  throw Error('Missing quote comparison')
export { QuoteReader, dayActivity, amountScales, pairedBasis, reviewReferences }
