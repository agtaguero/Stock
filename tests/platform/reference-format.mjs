// Manual only. The live adapter receives a temporary link. Never print it,
// return file contents, log an exception or archive prices or factors.
import { QuoteReader } from './activity-runtime.mjs'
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
  let prices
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
      prices = days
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
      const shared = new Map(days.map(d => [d.date, d.factor]))
      const match = prices.filter(d => shared.has(d.date)).length
      console.log('Reference overlap', match)
      if (!match) return false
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
