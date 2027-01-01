import { aShareSymbol, closedMinuteDate } from '@stock/contracts'

export type RecordFields = Record<string, unknown>
export function record(v: unknown): v is RecordFields {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}
export function hundredths(x: unknown, max: number) {
  if (typeof x !== 'number' || x < 0 || x > max) return null
  const n = Math.round(x * 100)
  return Number.isSafeInteger(n) && n / 100 === x ? n : null
}

export const marketEndpoint = 'https://api.winmale.com/v1/analysis/xs/eval'

// Only these two fixed, anonymous wmshare reads. Never accept an expression,
// an endpoint or an account from the renderer.
function readBody(symbol: string, date?: string) {
  const code = symbol.slice(0, 6)
  const op =
    date === undefined
      ? 'kline.snapshot(' + JSON.stringify(code) + ')'
      : 'kline.query_min_bars(' + JSON.stringify(code) + ', ' + JSON.stringify(date) + ')'
  return JSON.stringify({
    symbol: code,
    xs_lines: ['return ' + op],
    args: { 'print.plain': true },
    script_files: {},
    mode: 'call',
    market: 'cn',
  })
}

export function stockRequest(input: unknown) {
  if (typeof input !== 'string' || aShareSymbol(input) !== input) return null
  return { symbol: input, body: readBody(input) }
}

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
  return { query: { date, symbol }, body: readBody(symbol, date) }
}
