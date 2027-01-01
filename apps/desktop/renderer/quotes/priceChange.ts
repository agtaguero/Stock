export type Scale = 100 | 1000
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

export function dayChange(last: number, prior: number) {
  const bp = change(last, prior)
  if (bp === 0n && last !== prior) return last > prior ? '涨幅不足 0.01%' : '跌幅不足 0.01%'
  return percent(bp)
}
