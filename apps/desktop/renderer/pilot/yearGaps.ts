// D review. Only the four daily series enter this code. No Python results,
// alternate dates or filled-in trades are used in the original experiment.
import { annualDates, type YearRow } from './yearReview'

export const fees = [0, 5, 10, 15, 20, 25, 50] as const
export const stress = [-500, -250, -200, -100, -50, 0, 50, 100, 200, 250, 500] as const
const unit = 10000n
type Mark = { slot: number; delta: bigint }
type Influence =
  | { state: 'behind' | 'empty' }
  | { state: 'all'; first: number }
  | { state: 'reversed'; first: number; last: number; taken: number; before: string; remaining: string }

function influence(points: Mark[], edge: bigint): Influence {
  if (!points.length) return { state: 'empty' }
  if (edge <= 0n) return { state: 'behind' }
  // Keep the worst rows first. Find the largest non-empty remainder with a
  // non-positive sum. At equal deltas, retain later signals before earlier ones.
  const kept = [...points].sort((l, r) =>
    l.delta === r.delta ? r.slot - l.slot : l.delta < r.delta ? -1 : 1,
  )
  const first = kept.at(-1)!.slot
  let sum = 0n
  for (const [i, v] of kept.entries()) {
    const trial = sum + v.delta
    if (trial > 0n) {
      if (!i) return { state: 'all', first }
      return {
        state: 'reversed',
        first,
        last: v.slot,
        taken: kept.length - i,
        before: String(trial),
        remaining: String(sum),
      }
    }
    sum = trial
  }
  throw Error('不一致的年度差额')
}

const sessions = annualDates()
export function stressYear(rows: YearRow[], pick: 0 | 1, other: 2 | 3, fee: number) {
  if (
    rows.length !== Math.floor(sessions.length / 3) ||
    !(pick === 0 || pick === 1) ||
    !(other === 2 || other === 3) ||
    !fees.some(v => v === fee)
  )
    throw RangeError('需要完整年度和已登记的试算')
  let raw = 0n,
    wins = 0,
    ties = 0
  const points: Mark[] = []
  const quarters = [0, 1, 2, 3].map(() => ({ count: 0, sum: 0n }))
  for (const [i, row] of rows.entries()) {
    if (row.days.length !== 3 || row.days.some((d, j) => d !== sessions[3 * i + j]))
      throw Error('全年窗口顺序不符')
    const g = row.gross
    if (g === null && row.issue) continue
    if (
      row.issue ||
      !g ||
      g.length !== 4 ||
      !g.every(v => typeof v === 'string' && /^(0|-?[1-9][0-9]{0,27})$/.test(v))
    )
      throw Error('窗口与可比结果不符')
    const observed = BigInt(g[pick]) - BigInt(g[other])
    raw += observed
    const delta = observed - BigInt(fee) * unit
    if (delta > 0n) wins++
    if (!delta) ties++
    points.push({ slot: i, delta })
    const q = quarters[Math.ceil(Number(row.days[0].slice(5, 7)) / 3) - 1]
    q.count++
    q.sum += delta
  }
  const valid = points.length,
    missing = rows.length - valid
  const scale = BigInt(valid) * unit,
    holes = BigInt(missing) * unit
  const value = raw - scale * BigInt(fee)
  const cost = valid ? String(raw > 0n ? (raw + scale - 1n) / scale : 0n) : null
  let minimum: string | null = null
  const scenarios: string[] = []
  if (valid && missing) {
    // Strict annual lead. For a positive S, truncation alone fails at an
    // exact tie. For a deficit, the integer after the quotient is required.
    const start = value > 0n ? -((value - 1n) / holes) : -value / holes + 1n
    if (value + holes * start <= 0n || value + holes * (start - 1n) > 0n) throw Error('缺口边界不符')
    minimum = String(start)
    for (const v of stress) scenarios.push(String(value + holes * BigInt(v)))
  }
  const omitted = quarters.map(q => ({
    count: valid - q.count,
    total: valid === q.count ? null : String(value - q.sum),
  }))
  return {
    pick,
    other,
    fee,
    valid,
    missing,
    wins,
    ties,
    losses: valid - ties - wins,
    total: valid ? String(value) : null,
    cost,
    minimum,
    scenarios,
    omitted,
    removal: influence(points, value),
  }
}
