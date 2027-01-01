// Manual only. The live adapter receives a temporary link. Never print it,
// return file contents, log an exception or archive prices or factors.
import { QuoteReader, reviewReferences } from './activity-runtime.mjs'
import { windows } from './basis-windows.mjs'
const venue = { SH_REFERENCE: 'SH', SZ_REFERENCE: 'SZ' }[process.env.SAMPLE]
if (
  !venue ||
  process.env.GITHUB_REPOSITORY !== 'agtaguero/Stock' ||
  process.env.GITHUB_ACTIONS !== 'true' ||
  process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch'
)
  throw Error('Manual reference check only')
const symbol = venue === 'SH' ? '600667.SH' : '000001.SZ'
async function verify() {
  const reader = new QuoteReader(fetch)
  const first = await reader.get(symbol)
  if (!first.ok || first.retryAt) {
    console.log(
      'Reference stopped',
      'quote',
      first.ok ? 'backoff' : first.issue,
      first.connection?.reason ?? '',
    )
    return false
  }
  let origin
  for (const file of ['origin', 'factor']) {
    const r = await reader.dayReference({ file, symbol })
    if (!r.ok || r.retryAt) {
      console.log('Reference stopped', file, r.ok ? 'backoff' : r.issue, r.connection?.reason ?? '')
      return false
    }
    const h = r.history
    const { rows, today, earlier, rejected, days } = h
    const identity = h.file === file && h.source === 'moneytree' && h.symbol === symbol
    const ordered = days.every((d, i) => !i || d.date < days[i - 1].date)
    const present = windows(venue).flatMap(pair => pair.map(day => days.some(v => v.date === day)))
    console.log(
      'Reference format',
      file,
      JSON.stringify({
        rows,
        today,
        earlier,
        rejected,
        eligible: days.length,
        identity,
        ordered,
        present,
      }),
    )
    if (
      !identity ||
      !ordered ||
      days.length + rejected + today + earlier !== rows ||
      !present.every(Boolean)
    )
      return false
    if (file === 'origin') {
      origin = h
      console.log(
        'Reference coverage',
        JSON.stringify({
          references: days.filter(d => d.prior !== null).length,
          priorDifferent: days.filter(
            (d, i) => i + 1 < days.length && d.prior !== null && d.prior !== days[i + 1].close,
          ).length,
        }),
      )
    } else {
      const { results, counts } = reviewReferences(first.quote, origin, h)
      const check = windows(venue).map(([a, b]) => {
        const row = results.find(d => d.day.date === b)
        return { consecutive: row?.previous?.date === a, reference: row?.reference, ratio: row?.ratio }
      })
      const affected = results.filter(d => d.reference === 'different')
      const explained = affected.filter(d => d.ratio === 'same' || d.ratio === 'rounds').length
      const quote = first.quote
      console.log(
        'Reference review',
        venue,
        JSON.stringify({
          counts,
          explained,
          check,
          warning: quote.stale || quote.degraded,
          echo: quote.evidence.identity !== 'request-only',
        }),
      )
      if (
        !counts.factorDates ||
        (!counts.aligned && !counts.mismatch) ||
        check.some(d => !d.consecutive || d.ratio === 'missing')
      )
        return false
    }
  }
  return true
}
try {
  if (!(await verify())) process.exitCode = 1
} catch {
  console.log('Reference format not verified')
  process.exitCode = 1
}
