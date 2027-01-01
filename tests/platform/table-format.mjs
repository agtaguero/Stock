// One public dated file, no repository inputs, raw rows, request URLs or exception text in logs.
import { QuoteReader } from './activity-runtime.mjs'
const date = { TABLE_1231: '2026-12-31', TABLE_1230: '2026-12-30' }[process.env.SAMPLE]
if (
  !date ||
  process.env.GITHUB_REPOSITORY !== 'agtaguero/Stock' ||
  process.env.GITHUB_ACTIONS !== 'true' ||
  process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch'
)
  throw Error('Manual dated table required')
async function check() {
  const phases = []
  const reader = new QuoteReader(async (...params) => {
    const response = await fetch(...params)
    phases.push(response.status)
    return response
  })
  const result = await reader.marketTable(date)
  if (!result.ok || result.retryAt) {
    console.log(
      'Table stopped',
      date,
      phases,
      result.ok ? 'backoff' : result.issue,
      result.connection?.reason ?? '',
    )
    return false
  }
  const { entries, source, total, outside, badActivity, badPrice } = result.table
  const report = ['SH', 'SZ'].map(exchange => {
    const rows = entries.filter(r => r.symbol.endsWith('.' + exchange))
    let up = 0,
      down = 0,
      flat = 0,
      unknown = 0
    for (const r of rows) {
      if (r.priorFen === null) unknown++
      else if (r.closeFen > r.priorFen) up++
      else if (r.closeFen < r.priorFen) down++
      else flat++
    }
    return {
      exchange,
      rows: rows.length,
      up,
      down,
      flat,
      unknown,
      activity: rows.filter(v => v.shares !== null && v.amountFen !== null).length,
      example: rows.some(v => v.symbol === (exchange === 'SH' ? '600667.SH' : '000001.SZ')),
    }
  })
  const aligned = result.table.date === date && source === 'moneytree'
  const unique = new Set(entries.map(v => v.symbol)).size === entries.length
  const complete = entries.length + outside + badPrice + badActivity === total
  const exact = entries.every(v =>
    [v.priorFen ?? 0, v.openFen, v.closeFen, v.highFen, v.lowFen, v.shares ?? 0, v.amountFen ?? 0].every(
      Number.isSafeInteger,
    ),
  )
  console.log(
    'Table coverage',
    date,
    JSON.stringify({
      phases,
      columns: 11,
      total,
      outside,
      badPrice,
      badActivity,
      aligned,
      unique,
      complete,
      exact,
      report,
    }),
  )
  return aligned && unique && complete && exact && phases.length === 2 && report.every(v => v.rows > 0)
}
try {
  if (!(await check())) process.exitCode = 1
} catch {
  console.log('Table check could not finish')
  process.exitCode = 1
}
