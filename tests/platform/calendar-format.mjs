// A manual public aggregate. No codes, dates in the log, authentication or response files.
import { registerHooks } from 'node:module'
if (
  !['CALENDAR', 'CAL_CONTROL', 'CAL_JANUARY', 'CAL_BASELINE'].includes(process.env.SAMPLE) ||
  process.env.GITHUB_REPOSITORY !== 'agtaguero/Stock' ||
  process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
  process.env.GITHUB_ACTIONS !== 'true'
)
  throw Error('Only available in the manual calendar format check')
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '../../apps/desktop/renderer/quotes/sessionPlan')
      return { url: new URL(specifier + '.ts', import.meta.url).href, shortCircuit: true }
    if (specifier === '@stock/contracts')
      return {
        url: new URL('../../packages/contracts/online.ts', import.meta.url).href,
        shortCircuit: true,
      }
    return next(specifier, context)
  },
})
const { auditCalendar, windows } = await import('./calendar-count.ts')
hook.deregister()
const job = process.env.SAMPLE
const [start, end, limit] = {
  CALENDAR: ['2026-12-21', '2027-01-10', 21],
  CAL_CONTROL: ['2026-09-21', '2026-10-11', 21],
  CAL_JANUARY: ['2027-01-01', '2027-01-10', 10],
  CAL_BASELINE: ['2026-01-01', '2026-01-10', 10],
}[job]
const dates = windows[job]
if (dates.length !== limit || dates[0] !== start || dates.at(-1) !== end)
  throw Error('Unexpected sample')
try {
  const response = await fetch(
    'https://api.ashareapi.com/v1/trade-calendar?start=' + start + '&end=' + end + '&limit=' + limit,
    {
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.timeout(12000),
    },
  )
  console.log('HTTP', response.status)
  if (!response.ok) process.exit(1)
  const chunks = []
  let bytes = 0
  for await (const chunk of response.body) {
    if ((bytes += chunk.length) > 131072) process.exit(1)
    chunks.push(chunk)
  }
  const raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
  const check = auditCalendar(raw, job)
  console.log('Calendar comparison', JSON.stringify(check))
  if (!check.response)
    console.log(
      'Service result',
      raw?.ok === false ? 'unsuccessful' : 'unknown',
      'backoff',
      Number(raw?.retry_after_s) > 0,
    )
  if (!check.complete) process.exitCode = 1
  else if (Object.values(check.disagreements).some(v => v))
    console.log('::warning::Differences found. Use published exchange schedules only.')
} catch {
  console.log('No verified calendar response')
  process.exitCode = 1
}
