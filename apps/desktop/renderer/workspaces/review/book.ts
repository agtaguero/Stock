import type { Portfolio, Quote } from '@stock/contracts'

export function markBook(book: Portfolio, quotes: Quote[]) {
  const index = new Map(quotes.map(q => [q.symbol, q]))
  if (
    index.size !== quotes.length ||
    !Number.isSafeInteger(book.cashFen) ||
    book.cashFen < 0 ||
    !Number.isSafeInteger(book.previousFen) ||
    !Number.isSafeInteger(book.initialFen) ||
    book.previousFen <= 0 ||
    book.initialFen <= 0 ||
    book.positions.reduce((sum, p) => sum + p.targetBp, 0) > 10000
  )
    return null
  const positions = book.positions.map(row => {
    const quote = index.get(row.symbol)
    if (
      !quote ||
      !Number.isSafeInteger(row.shares) ||
      row.shares <= 0 ||
      !Number.isSafeInteger(row.targetBp) ||
      row.targetBp < 0 ||
      !Number.isFinite(quote.price) ||
      quote.price <= 0
    )
      return null
    const value = Math.round(quote.price * 100) * row.shares
    return { ...row, quote, value }
  })
  // No partial totals or substitutes from a different frame.
  if (positions.some(p => !p) || new Set(positions.map(p => p?.symbol)).size !== positions.length)
    return null
  const confirmed = positions.filter(p => p !== null)
  const equity = book.cashFen + confirmed.reduce((sum, p) => sum + p.value, 0)
  if (!Number.isSafeInteger(equity) || equity <= 0) return null
  const holdings = confirmed.map(row => ({ ...row, actual: (100 * row.value) / equity }))
  const allocations = ['A', 'B', 'C'].map(team => {
    const group = holdings.filter(row => row.team === team)
    return {
      team,
      target: group.reduce((sum, row) => sum + row.targetBp, 0) / 100,
      actual: (group.reduce((sum, row) => sum + row.value, 0) * 100) / equity,
    }
  })
  const cash = (book.cashFen * 100) / equity
  allocations.push({
    team: '现金',
    target: 100 - allocations.reduce((s, p) => s + p.target, 0),
    actual: cash,
  })
  return {
    equity,
    cash,
    holdings,
    allocations,
    daily: (100 * (equity - book.previousFen)) / book.previousFen,
    total: (100 * (equity - book.initialFen)) / book.initialFen,
  }
}
