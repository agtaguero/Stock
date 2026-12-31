import { shanghaiStamp, type AsOfReport, type LocalEdition, type OnlineQuote } from '@stock/contracts'

// The local store records Shanghai time to microseconds. A commitment at
// .000001 must not be pulled back to a request made at .000 on the same second.
function micros(stamp: string) {
  const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?\+08:00$/.exec(stamp)
  if (!match) return NaN
  const epoch = Date.parse(match[1] + '+08:00')
  if (!Number.isFinite(epoch) || shanghaiStamp(epoch).replace(' ', 'T') !== match[1]) return NaN
  const value = epoch * 1000 + Number((match[2] ?? '').padEnd(6, '0'))
  return Number.isSafeInteger(value) ? value : NaN
}

export function beforeQuery(edition: LocalEdition, quote: OnlineQuote) {
  return micros(edition.committed) <= quote.evidence.requestedAt * 1000
}

// Pin an existing receipt. Never import a quote into the local database or
// send any prices, query results or file data through the quote transport.
export function archiveQuery(edition: LocalEdition, quote: OnlineQuote) {
  if (
    !beforeQuery(edition, quote) ||
    quote.evidence.source !== 'ashareapi/quote' ||
    quote.evidence.scope !== 'personal-display' ||
    quote.evidence.basis !== 'unadjusted-per-guide'
  )
    return null
  const collected = edition.committed.slice(0, 10)
  const closed = edition.committed.slice(11, 19) >= '15:00:00'
  const cutoff = shanghaiStamp(quote.evidence.requestedAt).slice(0, 10)
  const dates = quote.bars
    .map(b => b.date)
    .filter(
      d =>
        d < cutoff &&
        (d < collected || (closed && d === collected)) &&
        d >= '2005-01-01' &&
        d <= '2027-12-31',
    )
  if (!dates.length) return null
  const end = dates[0]
  // Local snapshots are deliberately bounded to 366 calendar days.
  const start = dates.filter(d => Date.parse(end) - Date.parse(d) < 366 * 86400000).at(-1)!
  return { symbol: quote.symbol, version: edition.id, start, end }
}

type Point = AsOfReport['days'][number]
export function reconcileArchive(quote: OnlineQuote, edition: LocalEdition, snapshot: AsOfReport) {
  const range = archiveQuery(edition, quote)
  const source = edition.summary.source
  const bound = micros(edition.committed)
  if (
    !range ||
    snapshot.start !== range.start ||
    snapshot.end !== range.end ||
    snapshot.version !== range.version ||
    snapshot.symbol !== range.symbol ||
    snapshot.scope !== 'local-review' ||
    snapshot.source !== source ||
    micros(snapshot.asOf) !== bound ||
    !/^[a-f0-9]{64}$/.test(snapshot.digest)
  )
    return null

  const table = new Map<string, { quoteFen?: number; point?: Point }>()
  const represented = new Set<string>()
  const inRange = (day: string) => day >= range.start && day <= range.end
  for (const bar of quote.bars) {
    if (!inRange(bar.date)) continue
    const quoteFen = Math.round(bar.last * 100)
    if (
      table.has(bar.date) ||
      !Number.isSafeInteger(quoteFen) ||
      quoteFen <= 0 ||
      quoteFen / 100 !== bar.last
    )
      return null
    table.set(bar.date, { quoteFen })
  }
  const skipped = quote.bars.length - table.size
  for (const point of snapshot.days) {
    const saved = micros(point.committed)
    if (
      !inRange(point.day) ||
      represented.has(point.day) ||
      point.version > range.version ||
      !Number.isSafeInteger(point.version) ||
      point.version <= 0 ||
      !(
        micros(point.received) <= micros(point.checked) &&
        micros(point.checked) <= saved &&
        saved <= bound
      ) ||
      point.basis !== (source === 'tushare' ? 'daily-schema' : 'declared-raw') ||
      point.status !== (source === 'baostock' ? 'file-trading' : 'unknown') ||
      !Number.isSafeInteger(point.closeFen) ||
      point.closeFen <= 0 ||
      (point.referenceFen !== null &&
        (!Number.isSafeInteger(point.referenceFen) || point.referenceFen <= 0))
    )
      return null
    represented.add(point.day)
    table.set(point.day, { ...table.get(point.day), point })
  }
  for (const day of snapshot.gaps) {
    if (!inRange(day) || represented.has(day)) return null
    represented.add(day)
    if (!table.has(day)) table.set(day, {})
  }

  for (const day of table.keys()) if (!represented.has(day)) return null
  const rows = Array.from(table.keys())
    .sort()
    .reverse()
    .map(day => {
      const { quoteFen, point } = table.get(day)!
      const kind =
        quoteFen === undefined
          ? point
            ? 'file'
            : 'neither'
          : !point
            ? 'online'
            : quoteFen === point.closeFen
              ? 'same'
              : 'different'
      return { day, quoteFen, point, kind } as const
    })
  const count = (kind: (typeof rows)[number]['kind']) => rows.filter(r => r.kind === kind).length
  return {
    ...range,
    source,
    digest: snapshot.digest,
    committed: edition.committed,
    skipped,
    rows,
    same: count('same'),
    different: count('different'),
    single: count('online') + count('file'),
    absent: count('neither'),
  }
}
