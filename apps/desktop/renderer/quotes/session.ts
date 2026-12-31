import {
  aShareSymbol,
  quoteSession,
  shanghaiStamp,
  type OnlineBar,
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

function fen(price: number) {
  const n = Math.round(price * 100)
  if (!Number.isSafeInteger(n) || n <= 0 || n / 100 !== price) throw Error('价格未精确到分')
  return BigInt(n)
}

// Round half away from zero once, in basis points. The two prices are positive
// integer fen. BigInt keeps even the extreme values admitted by the quote parser exact.
export function change(close: number, base: number) {
  const a = fen(close),
    b = fen(base)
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

function toPoint(bar: OnlineBar | undefined, base: number): Point | null {
  return bar ? { close: bar.last, lots: bar.lots, bp: change(bar.last, base) } : null
}

function historical(quote: OnlineQuote, before: string) {
  const rows = new Map<string, OnlineBar>()
  let outside = 0,
    unconfirmed = 0
  for (const bar of quote.bars) {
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
  const left = historical(a, before),
    right = historical(b, before)
  const common = [...left.rows.keys()].filter(d => right.rows.has(d)).sort()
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
    rightOnly: right.rows.size - common.length,
  }
  if (dates.length < 2) return result
  const first = dates[0]!,
    last = dates.at(-1)!
  const l0 = left.rows.get(first)!.last,
    r0 = right.rows.get(first)!.last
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
        left: toPoint(left.rows.get(date), l0),
        right: toPoint(right.rows.get(date), r0),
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
