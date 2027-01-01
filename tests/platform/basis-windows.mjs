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
