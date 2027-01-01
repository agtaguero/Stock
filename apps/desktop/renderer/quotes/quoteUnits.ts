import { activityUnits } from '@stock/contracts'

// One yuan or one lot is 100 of the comparison unit (fen or shares).
// Convert the decoded decimal without rounding, even near integer limits.
export function hundredths(x: number | null) {
  if (x === null) return null
  const n = activityUnits(x)
  if (n === null || n % 1_000_000n !== 0n) return 'invalid'
  const v = Number(n / 1_000_000n)
  return Number.isSafeInteger(v) ? v : 'invalid'
}

export function compareUnits(value: number | null, reference: number | null) {
  if (value == null || reference == null) return '缺项'
  const units = hundredths(reference)
  if (units === 'invalid') return '精度不同'
  return value === units ? '相同' : '不同'
}
