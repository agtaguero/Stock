// Shared CSV units, calendar and quote identity for local minute and daily evidence.
import {
  aShareSymbol,
  quoteSession,
  shanghaiStamp,
  type OnlineBar,
  type OnlineQuote,
} from '@stock/contracts'

export class BarFileError extends Error {}
export function invalid(line: number, reason: string): never {
  throw new BarFileError('第 ' + line + ' 行' + reason + '。未采用该文件。')
}
export function cells(raw: string, line: number) {
  if (raw.length > 512) invalid(line, '过长')
  return raw.split(',').map(v => {
    if (!v.includes('"')) return v
    if (!/^"[^"]*"$/.test(v)) invalid(line, '引号格式有误')
    return v.slice(1, -1)
  })
}
export function dateValid(iso: string) {
  return (
    /^\d{4}-\d\d-\d\d$/.test(iso) &&
    Number.isFinite(Date.parse(iso)) &&
    new Date(iso).toISOString().slice(0, 10) === iso &&
    quoteSession(iso) === true
  )
}
// BaoStock prices may carry four decimal places. No rounding to fēn.
export function scaled(value: string, line: number, amount = false) {
  const parts = /^(0|[1-9]\d{0,17})(?:\.(\d{1,4}))?$/.exec(value)
  if (!parts) invalid(line, '金额需要普通十进制数，最多四位小数')
  const n = BigInt(parts[1] + (parts[2] ?? '').padEnd(4, '0'))
  if (!amount && (n <= 0n || n >= 10_000_000_000_000n)) invalid(line, '价格须为正且不超范围')
  return n
}
export function price4(n: number | null | undefined, signed = false) {
  if (n == null) return '—'
  const tail = String(Math.abs(n) % 10000)
    .padStart(4, '0')
    .replace(/(\d{2}.*?)0+$/, '$1')
  return (n < 0 ? '−' : signed && n > 0 ? '+' : '') + Math.floor(Math.abs(n) / 10000) + '.' + tail
}
export function normalized(bar: OnlineBar) {
  function field(n: number) {
    const fen = Math.round(n * 100)
    if (!(n > 0 && n < 1e9) || fen / 100 !== n) throw new BarFileError('在线原价精度待核。')
    return fen * 100
  }
  if (bar.high < Math.max(bar.open, bar.last) || bar.low > Math.min(bar.open, bar.last))
    throw new BarFileError('在线高低价待核。')
  return { open: field(bar.open), high: field(bar.high), low: field(bar.low), last: field(bar.last) }
}
export function historyRows(q: OnlineQuote) {
  const e = q.evidence
  if (
    e.scope !== 'personal-display' ||
    e.source !== 'ashareapi/quote' ||
    e.basis !== 'unadjusted-per-guide' ||
    aShareSymbol(q.symbol) !== q.symbol ||
    ![e.requestedAt, q.receivedAt, e.checkedAt].every(
      n => Number.isSafeInteger(n) && n > 0 && n < 8640000000000000 - 86400000,
    ) ||
    e.requestedAt > q.receivedAt ||
    q.receivedAt > e.checkedAt ||
    !q.bars.length ||
    q.bars.length > 30
  )
    throw new BarFileError('在线原价来源、代码或时钟待核。')
  const before = shanghaiStamp(e.requestedAt).slice(0, 10)
  const quotes = new Map<string, OnlineBar>()
  let previous: string | undefined
  for (const bar of q.bars) {
    if (!dateValid(bar.date) || (previous && previous <= bar.date))
      throw new BarFileError('在线行情日历或日期顺序待核。')
    previous = bar.date
    if (bar.date < before) quotes.set(bar.date, bar)
  }
  if (!quotes.size) throw new BarFileError('没有早于原价请求日的历史记录。')
  return { quotes, before }
}
