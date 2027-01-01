import { activityUnits } from '@stock/contracts'

// Follow-up diagnostics only. No scale or rounding changes the original result.
export function amountScales(rows: { yuan: number | null; amount: number | null }[]) {
  const factors = [100n, 1000n, 10000n, 100000000n]
  const out = {
    over: 0,
    under: 0,
    secondLarger: factors.map(() => 0),
    firstLarger: factors.map(() => 0),
    firstToFloat: 0,
    secondToFloat: 0,
  }
  const near = (a: bigint, b: bigint) => (a > b ? a - b : b - a) * 10_000n < a
  for (const row of rows) {
    const a = activityUnits(row.yuan)
    const b = activityUnits(row.amount)
    if (!a || !b || a === b) continue
    if (b > a) out.over++
    else out.under++
    if (Math.fround(row.yuan!) === row.amount) out.firstToFloat++
    if (Math.fround(row.amount!) === row.yuan) out.secondToFloat++
    factors.forEach((k, i) => {
      if (near(a, b * k)) out.firstLarger[i]++
      if (near(a * k, b)) out.secondLarger[i]++
    })
  }
  return out
}
