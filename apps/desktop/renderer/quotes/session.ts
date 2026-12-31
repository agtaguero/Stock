import {
  aShareSymbol,
  quoteSession,
  shanghaiStamp,
  indices,
  type DailyHistory,
  type OnlineQuote,
} from '@stock/contracts'

export const ranges = [
  ['5', '近 5 个共同日'],
  ['10', '近 10 个共同日'],
  ['all', '全部共同日'],
] as const
export type Range = (typeof ranges)[number][0]
export type Side = 'left' | 'right'
export type Point = { close: number; lots: number | null; bp: bigint }
export type SessionDay = { date: string; left: Point | null; right: Point | null }

type Scale = 100 | 1000
function scaled(price: number, scale: Scale) {
  const n = Math.round(price * scale)
  if (!Number.isSafeInteger(n) || n <= 0 || n / scale !== price) throw Error('原价或点位精度错误')
  return BigInt(n)
}

// Round half away from zero once, in basis points. The two prices are positive
// integers in the same unit. BigInt keeps even the extreme values admitted by the quote parser exact.
export function change(close: number, base: number, scale: Scale = 100) {
  const a = scaled(close, scale),
    b = scaled(base, scale)
  const diff = a - b
  return (diff < 0n ? -1n : 1n) * (((diff < 0n ? -diff : diff) * 20000n + b) / (2n * b))
}
export function percent(bp: bigint) {
  const n = bp < 0n ? -bp : bp
  return (
    (bp < 0n ? '−' : bp > 0n ? '+' : '') +
    (n / 100n).toLocaleString('zh-CN') +
    '.' +
    String(n % 100n).padStart(2, '0') +
    '%'
  )
}

type Close = { date: string; last: number; lots?: number | null }
function toPoint(bar: Close | undefined, base: number, scale: Scale): Point | null {
  return bar ? { close: bar.last, lots: bar.lots ?? null, bp: change(bar.last, base, scale) } : null
}

function historical(bars: Close[], before: string) {
  const rows = new Map<string, Close>()
  let outside = 0,
    unconfirmed = 0
  for (const bar of bars) {
    if (bar.date >= before) outside++
    else if (quoteSession(bar.date) !== true) unconfirmed++
    else rows.set(bar.date, bar)
  }
  return { rows, outside, unconfirmed }
}

export function sameDates(a: OnlineQuote, b: OnlineQuote, range: Range) {
  if (
    a.symbol === b.symbol ||
    [a, b].some(
      q =>
        aShareSymbol(q.symbol) !== q.symbol ||
        q.evidence.source !== 'ashareapi/quote' ||
        q.evidence.scope !== 'personal-display' ||
        q.evidence.basis !== 'unadjusted-per-guide' ||
        q.evidence.requestedAt > q.receivedAt ||
        q.receivedAt > q.evidence.checkedAt,
    )
  )
    throw Error('只比较两只不同股票的原价查询')
  // Cross-midnight refresh must never admit the earlier request's open day.
  const before = shanghaiStamp(Math.min(a.evidence.requestedAt, b.evidence.requestedAt)).slice(0, 10)
  return aligned(a.bars, b.bars, before, range, 100, 100)
}

export type Period = '20' | '60' | '120' | 'all'
export function historyCutoff(a: DailyHistory, b?: DailyHistory) {
  if (a.symbol === b?.symbol) throw Error('重复标的')
  for (const q of b ? [a, b] : [a]) {
    if (
      q.source !== 'tickflow-free/klines' ||
      q.scope !== 'personal-display' ||
      q.basis !== 'unadjusted-per-request' ||
      (q.kind === 'stock'
        ? aShareSymbol(q.symbol) !== q.symbol
        : q.kind !== 'index' || !Object.hasOwn(indices, q.symbol)) ||
      ![q.requestedAt, q.receivedAt, q.checkedAt].every(Number.isSafeInteger) ||
      q.requestedAt < 0 ||
      q.requestedAt > q.receivedAt ||
      q.receivedAt > q.checkedAt ||
      q.bars.length < 1 ||
      q.bars.length > 250
    )
      throw Error('无法确认日线依据')
  }
  return shanghaiStamp(Math.min(a.requestedAt, b?.requestedAt ?? a.requestedAt)).slice(0, 10)
}

export function historyDates(a: DailyHistory, b: DailyHistory | undefined, range: Period) {
  const before = historyCutoff(a, b)
  return aligned(
    a.bars,
    b?.bars,
    before,
    range,
    a.kind === 'index' ? 1000 : 100,
    b?.kind === 'index' ? 1000 : 100,
  )
}

function aligned(
  firstSeries: Close[],
  second: Close[] | undefined,
  before: string,
  range: Range | Period,
  scaleA: Scale,
  scaleB: Scale,
) {
  const left = historical(firstSeries, before),
    right = historical(second ?? [], before)
  const common = [...left.rows.keys()].filter(d => !second || right.rows.has(d)).sort()
  const size = range === 'all' ? common.length : Number(range)
  const dates = common.slice(-size)
  const days: SessionDay[] = []
  const result = {
    before,
    days,
    available: common.length,
    matched: dates.length,
    excluded: left.outside + right.outside,
    calendarUnknown: left.unconfirmed + right.unconfirmed,
    leftOnly: left.rows.size - common.length,
    rightOnly: second ? right.rows.size - common.length : 0,
  }
  if (dates.length < 2) return result
  const first = dates[0]!,
    last = dates.at(-1)!
  const l0 = left.rows.get(first)!.last,
    r0 = right.rows.get(first)?.last ?? 0
  // quoteSession limits this loop to confirmed exchange calendars. Retain all
  // intermediate open days including a hole on both sides, never forward-fill.
  const end = Date.parse(last)
  for (let value = Date.parse(first); value <= end; value += 86400000) {
    const date = new Date(value).toISOString().slice(0, 10)
    const valid = quoteSession(date)
    if (valid === null) throw Error('区间交易日历不完整')
    if (valid)
      days.push({
        date,
        left: toPoint(left.rows.get(date), l0, scaleA),
        right: second ? toPoint(right.rows.get(date), r0, scaleB) : null,
      })
  }
  return result
}

export function traces(days: SessionDay[], side: Side) {
  const sections: { index: number; value: Point }[][] = []
  let gap = true
  days.forEach((day, index) => {
    const value = day[side]
    if (!value) {
      gap = true
      return
    }
    if (gap) sections.push([])
    sections.at(-1)!.push({ index, value })
    gap = false
  })
  return sections
}

export function cacheNote(quote: OnlineQuote, now: number) {
  const warnings = []
  if (quote.stale) warnings.push('旧缓存')
  if (quote.degraded) warnings.push('服务降级')
  if (now < quote.evidence.checkedAt) warnings.push('本机时钟倒退')
  else if (now - quote.receivedAt >= 300000) warnings.push('接收已超过 5 分钟')
  if (quote.evidence.identity === 'request-only') warnings.push('按请求代码关联')
  else if (quote.evidence.identity === 'code-only') warnings.push('仅回显代码')
  return warnings.join(' · ')
}
