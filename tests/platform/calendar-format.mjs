// A manual public aggregate. No codes, dates in the log, authentication or response files.
import { registerHooks } from 'node:module'
if (
  !['CALENDAR', 'CAL_CONTROL'].includes(process.env.SAMPLE) ||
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
const { auditCalendar, sample, control } = await import('./calendar-count.ts')
hook.deregister()
if (
  sample.length !== 21 ||
  sample[0] !== '2026-12-21' ||
  sample[20] !== '2027-01-10' ||
  control.length !== 21 ||
  control[0] !== '2026-09-21' ||
  control[20] !== '2026-10-11'
)
  throw Error('Unexpected sample')
const year = process.env.SAMPLE === 'CALENDAR'
try {
  const response = await fetch(
    year
      ? 'https://api.ashareapi.com/v1/trade-calendar?start=2026-12-21&end=2027-01-10&limit=21'
      : 'https://api.ashareapi.com/v1/trade-calendar?start=2026-09-21&end=2026-10-11&limit=21',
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
  const check = auditCalendar(raw, year ? sample : control)
  console.log('Calendar comparison', JSON.stringify(check))
  if (!check.complete) process.exitCode = 1
  else if (Object.values(check.disagreements).some(v => v))
    console.log('::warning::Differences found. Use published exchange schedules only.')
} catch {
  console.log('No verified calendar response')
  process.exitCode = 1
}
