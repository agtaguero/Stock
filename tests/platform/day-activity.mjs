// Two explicitly requested, credential-free queries. Never save or log market values.
import { registerHooks } from 'node:module'
const branch = process.env.SAMPLE
if (
  !['SH_ACTIVITY', 'SZ_ACTIVITY'].includes(branch) ||
  process.env.GITHUB_REPOSITORY !== 'agtaguero/Stock' ||
  process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
  process.env.GITHUB_ACTIONS !== 'true'
)
  throw Error('Requires the manual market contract job')
const symbol = branch === 'SH_ACTIVITY' ? '600667.SH' : '000001.SZ'
const alias = registerHooks({
  resolve(specifier, context, next) {
    const path =
      specifier === '@stock/contracts'
        ? '../../packages/contracts/online.ts'
        : specifier === './marketClose'
          ? '../../apps/desktop/main/marketClose.ts'
          : specifier === './basis'
            ? '../../apps/desktop/renderer/quotes/basis.ts'
            : null
    if (path) return { url: new URL(path, import.meta.url).href, shortCircuit: true }
    return next(specifier, context)
  },
})
const { QuoteReader } = await import('../../apps/desktop/main/quotes.ts')
const { dayActivity } = await import('../../apps/desktop/renderer/quotes/dayActivity.ts')
alias.deregister()

try {
  const reader = new QuoteReader(fetch)
  const a = await reader.get(symbol)
  console.log('First response', a.ok ? 'valid' : a.issue, a.retryAt ? 'backoff' : '')
  if (!a.ok || a.retryAt) process.exit(1)
  const b = await reader.reference(symbol)
  console.log('Reference response', b.ok ? 'valid' : b.issue, b.retryAt ? 'backoff' : '')
  if (!b.ok) process.exit(1)
  const result = dayActivity(a.quote, b.history)
  if (!result) process.exit(1)
  console.log(
    'Quality flags',
    JSON.stringify({
      firstStale: a.quote.stale,
      firstDegraded: a.quote.degraded,
      secondStale: b.history.stale,
      secondDegraded: b.history.degraded,
    }),
  )
  console.log('Day activity counts', JSON.stringify(result.summary))
  if (!result.summary.fullPairs || !result.summary.layout) process.exitCode = 1
} catch {
  console.log('Daily observations unavailable')
  process.exitCode = 1
}
