// One optional public format check. Do not store or log market values or response text.
import { registerHooks } from 'node:module'
import { shanghaiStamp, quoteSession } from '../../packages/contracts/online.ts'

// Node 24 strips the TS annotations. The sole runtime dependency of the
// desktop parser is the reviewed online contract, with no npm dependencies.
const alias = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@stock/contracts')
      return {
        url: new URL('../../packages/contracts/online.ts', import.meta.url).href,
        shortCircuit: true,
      }
    return next(specifier, context)
  },
})
const { closingReport } = await import('../../apps/desktop/main/marketClose.ts')
alias.deregister()
const kind = process.env.SAMPLE === 'TRADE' ? 'trade' : process.env.SAMPLE === 'UPDOWN' ? 'updown' : null
if (
  !kind ||
  process.env.GITHUB_REPOSITORY !== 'agtaguero/Stock' ||
  process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
  process.env.GITHUB_ACTIONS !== 'true'
)
  throw Error('Select one public market report in the manual check')
try {
  const until = shanghaiStamp(Date.now()).slice(0, 10)
  const response = await fetch('https://api.ashareapi.com/v1/market-overview?type=' + kind, {
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(12000),
  })
  console.log('HTTP', response.status)
  if (!response.ok) process.exit(1)
  let total = 0
  const chunks = []
  for await (const part of response.body) {
    if ((total += part.length) > 131072) process.exit(1)
    chunks.push(part)
  }
  const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
  const report = data?.ok === true && closingReport(data, kind, until)
  if (!report) {
    const text = typeof data?.data === 'string' ? data.data : ''
    const declarations = text.split(/\r?\n/).filter(l => l.includes('数据日期'))
    const matches = declarations[0]?.match(/\d{4}-\d\d-\d\d/g) || []
    const line = declarations[0]?.trimEnd()
    const tables = Array.isArray(data?.tables) ? data.tables : []
    const rows = Array.isArray(data?.structured) ? data.structured : []
    const rechecked =
      typeof line === 'string' &&
      matches.length &&
      Boolean(closingReport({ ...data, data: '> 数据日期 `' + matches[0] + '`' }, kind, until))
    console.log(
      'Format mismatch',
      JSON.stringify({
        ok: data?.ok === true,
        endpoint: data?.endpoint === 'market-overview',
        declarations: declarations.length,
        dates: matches.length,
        open: matches.length > 0 && quoteSession(matches[0]) === true,
        timeOrder: matches.length === 2 && matches[0] <= matches[1] && matches[1] <= until,
        repeated: rows.length !== new Set(rows.map(r => r?.指标)).size,
        simpleDate: !!rechecked,
        tables: tables.map(t => (Array.isArray(t) ? t.length : null)),
      }),
    )
    process.exit(1)
  }
  console.log(
    'Market summary format verified',
    JSON.stringify({
      kind: report.kind,
      dated: true,
      withRequest: report.serviceDay !== null,
      previous: report.sessionDate < until,
      unitChecked: true,
      indexCount: kind === 'trade' ? report.indices.length : 0,
      coverageChecked: kind === 'updown',
    }),
  )
} catch {
  console.log('Network error or invalid market response')
  process.exitCode = 1
}
