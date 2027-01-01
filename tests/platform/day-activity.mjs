// Two explicitly requested, credential-free queries. Never save or log market values.
import { QuoteReader, dayActivity, amountScales } from './activity-runtime.mjs'
const branch = process.env.SAMPLE
if (
  !['SH_ACTIVITY', 'SZ_ACTIVITY'].includes(branch) ||
  process.env.GITHUB_REPOSITORY !== 'agtaguero/Stock' ||
  process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
  process.env.GITHUB_ACTIONS !== 'true'
)
  throw Error('Requires the manual market contract job')
const symbol = branch === 'SH_ACTIVITY' ? '600667.SH' : '000001.SZ'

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
  console.log('Amount hypotheses', JSON.stringify(amountScales(result.rows)))
  if (!result.summary.fullPairs || !result.summary.layout) process.exitCode = 1
} catch {
  console.log('Daily observations unavailable')
  process.exitCode = 1
}
