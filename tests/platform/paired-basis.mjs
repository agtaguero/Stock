// Fixed, manually requested historical checks. Outputs are aggregate counts only.
import { QuoteReader, pairedBasis } from './activity-runtime.mjs'

const input = process.env.SAMPLE
const sh = input === 'SH_BASIS'
if (
  (!sh && input !== 'SZ_BASIS') ||
  process.env.GITHUB_REPOSITORY !== 'agtaguero/Stock' ||
  process.env.GITHUB_ACTIONS !== 'true' ||
  process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch'
)
  throw Error('Requires the manual contract job')
const symbol = sh ? '600667.SH' : '000001.SZ'
const pairs = sh
  ? [
      ['2026-06-29', '2026-06-30'],
      ['2026-10-16', '2026-10-19'],
      ['2026-10-15', '2026-10-16'],
    ]
  : [
      ['2026-06-11', '2026-06-12'],
      ['2026-09-23', '2026-09-24'],
      ['2026-09-22', '2026-09-23'],
    ]
async function check() {
  const reader = new QuoteReader(fetch)
  const replies = []
  for (const adjust of ['none', 'forward']) {
    const reply = await reader.longHistory({ symbol, adjust })
    console.log(
      'Long history',
      adjust,
      reply.ok ? reply.history.bars.length : reply.issue,
      reply.retryAt ? 'backoff' : '',
    )
    if (!reply.ok || reply.retryAt) return false
    replies.push(reply.history)
  }
  const [raw, ratio] = replies
  let prior
  let checked = 0
  for (const [i, [start, end]] of pairs.entries()) {
    const query = { symbol, start, end }
    const reply = await reader.rangeAdjusted(query)
    console.log('Pair', i + 1, reply.ok ? 'accepted' : reply.issue, reply.retryAt ? 'backoff' : '')
    if (!reply.ok) {
      if (reply.retryAt || !['empty', 'format'].includes(reply.issue)) return false
      continue
    }
    try {
      const result = pairedBasis(query, raw, ratio, reply.history)
      const sources = [raw, ratio, reply.history]
      console.log(
        'Coverage',
        i + 1,
        JSON.stringify({
          ...result.counts,
          stale: sources.some(v => v.stale),
          degraded: sources.some(v => v.degraded),
          requestOnly: sources.filter(v => v.identity === 'request-only').length,
          basisEcho: [raw, ratio].filter(v => v.basisEcho).length,
        }),
      )
      if (i === 1) prior = reply.history.bars[1]
      if (i === 2 && prior) {
        const overlap = reply.history.bars[0]
        if (prior.date !== overlap.date) return false
        console.log(
          'Overlap same fields',
          ['open', 'high', 'low', 'last'].filter(k => prior[k] === overlap[k]).length,
        )
      }
      checked++
    } catch {
      console.log('Incomplete common history', i + 1)
    }
    if (reply.retryAt) break
  }
  return checked === pairs.length
}
try {
  if (!(await check())) process.exitCode = 1
} catch {
  console.log('Could not complete the history check')
  process.exitCode = 1
}
