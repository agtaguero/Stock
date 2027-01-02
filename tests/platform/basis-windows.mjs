import { setTimeout as wait } from 'node:timers/promises'

// Only the manual contract log needs a duration. Never echo an absolute
// deadline, response header or server text. The reader bounds waits to one day.
export function backoffLabel(retryAt, now = Date.now()) {
  if (retryAt === undefined) return ''
  if (
    !Number.isSafeInteger(now) ||
    now < 0 ||
    !Number.isSafeInteger(retryAt) ||
    retryAt <= 0 ||
    retryAt - now > 86_400_000
  )
    return 'backoff unknown'
  return 'backoff ' + Math.ceil(Math.max(0, retryAt - now) / 1000) + 's'
}

// Keep both opt-in probes on the same fixed dates. See tests/performance/paired-basis.md.
export function windows(venue) {
  if (!['SH', 'SZ'].includes(venue)) throw Error('unknown market')
  return venue === 'SH'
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
}

// Only the two opt-in installation and contract checks use this generator.
// Resume after the caller has completely checked both previous responses.
// The shared runner reserves a full window on both sides of this procedure.
export async function* pacedWindows(venue, pause = wait) {
  for (const [i, pair] of windows(venue).entries()) {
    if (i > 0 && i % 2 === 0) await pause(62_000)
    yield [i, pair]
  }
}
