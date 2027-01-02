const decimal = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const count = new Intl.NumberFormat('zh-CN')
export const yuan = (n: number | null | undefined) => (n == null ? '—' : decimal.format(n / 100))
export const units = (n: number | null | undefined) => (n == null ? '—' : count.format(n))

export const spanUnits = (fen: number) => {
  const value = Math.abs(fen)
  return count.format(Math.floor(value / 100)) + '.' + String(value % 100).padStart(2, '0')
}
export function signed(fen: number | null) {
  return fen === null ? '—' : (fen > 0 ? '+' : fen < 0 ? '−' : '') + spanUnits(fen)
}
