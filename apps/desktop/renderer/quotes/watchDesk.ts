import { connectionMessage } from './connection'
import {
  aShareSymbol,
  type OnlineQuote,
  type QuoteGroup,
  type QuoteReply,
  type GroupReply,
  type QuoteIssue,
} from '@stock/contracts'
import { checkSnapshot } from './group'
import { maxPins } from './symbols'
import { compareRefresh, type RefreshView } from './watchRefresh'

export const pageSize = 5
export interface Boundary {
  date: string
  clean: boolean
}
export interface Board {
  page: QuoteGroup
  refresh?: RefreshView
  // A later omission clears the number and chart, but cannot erase a known date.
  history: ReadonlyMap<string, Boundary>
}
export type Update = { accepted: true; value: Board } | { accepted: false; reason: string }
const errors: Record<QuoteIssue, string> = {
  format: '返回的代码、日期或价格有误。',
  symbol: '请在真实行情中重新核对收藏。',
  cancelled: '查询已取消。',
  busy: '另一笔查询尚未结束。',
  clock: '本机时间异常，请检查系统时钟。',
  empty: '本页没有返回可用日线。',
  limit: '查询过于频繁，请稍后再试。',
  timeout: '等待行情超时。',
  network: '未能连接行情源，请检查网络。',
  unavailable: '暂时无法取得行情。',
  upstream: '行情源未能完成查询。',
}
export function pages(pins: string[]) {
  if (
    pins.length > maxPins ||
    pins.some(s => typeof s !== 'string' || aShareSymbol(s) !== s) ||
    new Set(pins).size !== pins.length
  )
    return []
  return Array.from({ length: Math.ceil(pins.length / pageSize) }, (_, i) =>
    pins.slice(i * pageSize, (i + 1) * pageSize),
  )
}

function single(quote: OnlineQuote): QuoteGroup {
  const {
    evidence: { requestedAt, checkedAt },
    receivedAt,
    symbol,
  } = quote
  return { requestedAt, receivedAt, checkedAt, rows: [{ symbol, quote }] }
}
function reject(reason: string): Update {
  return { accepted: false, reason }
}

// Shape, dates, cents and the full OHLC sequence are checked in the main process.
// Bind each IPC result to this exact page, independent of the selected chart.
export function acceptPage(codes: string[], result: QuoteReply | GroupReply, previous?: Board): Update {
  if (!result.ok) return reject(connectionMessage(result, errors[result.issue]))
  const wrong = '回包与本页代码不符，已停止更新。'
  if (pages(codes).length !== 1 || (codes.length === 1) !== 'quote' in result) return reject(wrong)
  const page = 'quote' in result ? single(result.quote) : result.group
  const { requestedAt, receivedAt, checkedAt, rows } = page
  if (
    previous &&
    (previous.page.rows.length !== codes.length ||
      previous.page.rows.some((v, i) => v.symbol !== codes[i]))
  )
    return reject(wrong)
  if (
    ![requestedAt, receivedAt, checkedAt].every(t => Number.isSafeInteger(t) && t > 0) ||
    checkedAt >= Date.UTC(10000, 0, 1) - 8 * 3600_000 ||
    requestedAt > receivedAt ||
    receivedAt > checkedAt ||
    (previous && requestedAt < previous.page.checkedAt)
  )
    return reject(errors.clock)
  if (rows.length !== codes.length || !rows.some(r => r.quote)) return reject(wrong)
  const history = new Map(previous?.history)
  for (const [i, { symbol, quote }] of rows.entries()) {
    if (symbol !== codes[i]) return reject(wrong)
    if (quote === null) continue
    const { evidence, bars } = quote
    if (
      quote.symbol !== symbol ||
      quote.receivedAt !== receivedAt ||
      !bars.length ||
      bars.length > 30 ||
      evidence.scope !== 'personal-display' ||
      evidence.source !== 'ashareapi/quote' ||
      evidence.requestedAt !== requestedAt ||
      evidence.checkedAt !== checkedAt ||
      (codes.length === 1 && evidence.groupSize !== undefined)
    )
      return reject(wrong)
    const date = bars[0].date
    const clean = !quote.degraded && !quote.stale
    const known = history.get(symbol)
    if (known && (date < known.date || (date === known.date && known.clean && !clean)))
      return reject(symbol + ' 的日期倒退或同日质量下降，已停止更新。')
    history.set(symbol, { date, clean })
  }
  if (codes.length > 1) {
    const reason = checkSnapshot(page, codes, previous?.page, [])
    if (reason) return reject(reason)
  }
  if (!previous) return { accepted: true, value: { page, history } }
  return { accepted: true, value: { page, history, refresh: compareRefresh(previous.page, page) } }
}
