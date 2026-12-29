import type { Quote } from '@stock/contracts'

export function subset(quotes: Quote[], watch: ReadonlySet<string>, onlyWatch: boolean, query: string) {
  const term = query.trim().toLowerCase()
  if (!term && !onlyWatch) return quotes
  return quotes.filter(
    q =>
      (!onlyWatch || watch.has(q.symbol)) &&
      (!term || q.name.toLowerCase().includes(term) || q.symbol.toLowerCase().includes(term)),
  )
}

export function toggle(watch: ReadonlySet<string>, symbol: string) {
  const next = new Set(watch)
  if (!next.delete(symbol)) next.add(symbol)
  return next
}

export function frameSummary(samples: number[]) {
  if (!samples.length) return null
  const sorted = samples.slice().sort((a, b) => a - b)
  return {
    n: sorted.length,
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1]!,
    over50: sorted.filter(x => x > 50).length,
  }
}

export function belongsToLoad(report: Record<string, unknown>, quotes: number, history: number) {
  const rows = report.load
  return (
    !!rows &&
    typeof rows === 'object' &&
    'quote_count' in rows &&
    'history_count' in rows &&
    rows.quote_count === quotes &&
    rows.history_count === history
  )
}
