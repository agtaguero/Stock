import {
  aShareSymbol,
  closedMinuteDate,
  type MinuteQuery,
  type MinuteReply,
  type ArchivedMinute,
} from '@stock/contracts'

type RecordFields = Record<string, unknown>
function record(v: unknown): v is RecordFields {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

export const archiveEndpoint = 'https://api.winmale.com/v1/analysis/xs/eval'

// A single fixed public kline.min_bars read (wmshare 4.66.4).
// Accept no provider syntax, filenames, options or credentials from the renderer.
export function archiveRequest(input: unknown, now: number) {
  if (
    !record(input) ||
    Object.keys(input).length !== 2 ||
    !Object.hasOwn(input, 'date') ||
    !Object.hasOwn(input, 'symbol')
  )
    return null
  const { date, symbol } = input
  if (
    typeof symbol !== 'string' ||
    aShareSymbol(symbol) !== symbol ||
    typeof date !== 'string' ||
    date.length !== 10 ||
    !closedMinuteDate(date, now)
  )
    return null
  const code = symbol.slice(0, 6)
  return {
    query: { date, symbol },
    body: JSON.stringify({
      symbol: code,
      xs_lines: [
        'return kline.query_min_bars(' + JSON.stringify(code) + ', ' + JSON.stringify(date) + ')',
      ],
      args: { 'print.plain': true },
      script_files: {},
      mode: 'call',
      market: 'cn',
    }),
  }
}

function hundredths(x: unknown, max: number) {
  if (typeof x !== 'number' || x < 0 || x > max) return null
  const n = Math.round(x * 100)
  return Number.isSafeInteger(n) && n / 100 === x ? n : null
}

function labelSlot(t: unknown, hm: unknown) {
  if (typeof t !== 'string' || !/^\d{2}:[0-5]\d$/.test(t) || t.replace(':', '') !== hm) return -1
  const n = Number(t.slice(0, 2)) * 60 + Number(t.slice(3))
  if (n >= 570 && n < 690) return n - 570
  if (n >= 780 && n <= 900) return n - 780 + 120
  return -1
}

function matches(x: RecordFields, query: MinuteQuery) {
  if (x.market != null && x.market !== 'cn') return false
  if (x.trading_day != null && x.trading_day !== query.date) return false
  for (const key of ['symbol', 'sym', 'code']) {
    const v = x[key]
    if (v != null && (typeof v !== 'string' || aShareSymbol(v) !== query.symbol)) return false
  }
  return !['adj', 'adjust', 'adjustment', 'adjustflag', 'fq', 'period', 'currency'].some(k => k in x)
}

function readMinute(raw: unknown, query: MinuteQuery): ArchivedMinute | null {
  if (!record(raw) || !matches(raw, query)) return null
  const slot = labelSlot(raw.t, raw.hm)
  const price = (x: unknown) => hundredths(x, 1e6)
  const closeFen = price(raw.close)
  // query_min_bars returns cumulative hands before SDK conversion to shares.
  const shares = hundredths(raw.volume, 1e8)
  const amountFen = hundredths(raw.amount, 1e11)
  if (slot < 0 || !closeFen || shares === null || amountFen === null) return null
  let spread: ArchivedMinute['spread'] = null
  if ([raw.open, raw.high, raw.low].some(v => v != null)) {
    const openFen = price(raw.open),
      highFen = price(raw.high),
      lowFen = price(raw.low)
    if (
      !openFen ||
      !lowFen ||
      !highFen ||
      highFen < Math.max(openFen, closeFen) ||
      lowFen > Math.min(openFen, closeFen)
    )
      return null
    spread = { openFen, highFen, lowFen }
  }
  const q = raw.quality
  const quality = q === 'sampled' || q === 'exact' || q === 'repaired' || q === 'sealed' ? q : 'unknown'
  return { slot, closeFen, spread, quality, shares, amountFen }
}

function updateLabel(v: unknown) {
  if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d$/.test(v)) return null
  const canonical = v.replace(' ', 'T')
  const ms = Date.parse(canonical + 'Z')
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 19) === canonical
    ? canonical.replace('T', ' ')
    : null
}

export function readMinutes(
  data: unknown,
  query: MinuteQuery,
  receivedAt: number,
  timing: { requestedAt: number; clock: () => number },
): MinuteReply {
  const bad = { ok: false, issue: 'format' } as const
  const time = { ok: false, issue: 'clock' } as const
  const missing = { ok: false, issue: 'empty' } as const
  const { requestedAt, clock } = timing
  if (
    !Number.isSafeInteger(receivedAt) ||
    receivedAt < requestedAt ||
    !closedMinuteDate(query.date, requestedAt)
  )
    return time
  if (!record(data)) return bad
  if (data.success === false || data.error) return { ok: false, issue: 'upstream' }
  if (data.success !== true || !record(data.data) || !matches(data, query) || !matches(data.data, query))
    return bad
  const source = data.data.result
  if (Array.isArray(source) && !source.length) return missing
  if (
    !record(source) ||
    !Array.isArray(source.bars) ||
    source.bar_n !== source.bars.length ||
    source.bar_n > 241 ||
    !matches(source, query) ||
    source.trading_day !== query.date
  )
    return bad
  if (!source.bar_n) return missing
  const updatedLabel = updateLabel(source.updated_at)
  if (!updatedLabel || updatedLabel.slice(0, 10) < query.date) return bad
  const bars: ArchivedMinute[] = []
  for (const row of source.bars) {
    const bar = readMinute(row, query)
    if (!bar || bar.slot <= (bars.at(-1)?.slot ?? -1)) return bad
    bars.push(bar)
  }
  const checkedAt = clock()
  if (
    !Number.isSafeInteger(checkedAt) ||
    checkedAt < receivedAt ||
    checkedAt >= Date.UTC(10000, 0, 1) - 8 * 3600_000
  )
    return time
  return {
    ok: true,
    archive: {
      symbol: query.symbol,
      date: query.date,
      updatedLabel,
      source: 'wmshare/min_bars',
      identity: source.symbol != null || source.sym != null ? 'echoed' : 'request-only',
      requestedAt,
      receivedAt,
      checkedAt,
      bars,
    },
  }
}
