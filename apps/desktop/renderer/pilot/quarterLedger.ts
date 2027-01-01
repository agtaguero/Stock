// One full quarter, integer fen. No storage, network, model or order bridge.
import { quoteSession } from '@stock/contracts'
import type { Outcome, Trace, Mode } from './cohortLedger'
import type { Entry } from './cohortInput'

export const names = {
  BASE: '同风险预算基准',
  B: 'B 队原始',
  B1: '等 1 分钟',
  B5: '等 5 分钟',
  B15: '等 15 分钟',
  B30: '等 30 分钟',
  ME: '本人自记',
  A: 'A 队模拟',
  C: 'C 队模拟',
  D: 'D 队实验',
} as const
export type Book = keyof typeof names
export const books = Object.keys(names) as Book[]
export type Value = number | null
export type Closing = {
  date: string
  equity: Value
  holding: Value
  fees: Value
  plans: Value
  filled: Value
  cash?: number
  shares?: number
  outcome?: Outcome | 'blocked' | null
}
export type Statement = { capital: number; rows: Closing[] }
export type Statements = Partial<Record<Book, Statement>>
export type Evidence = {
  confirmed: number
  failed: number
  unknown: number
  delivered: Value
  known: Value
  p95: Value
}
export type Message = { phone: Evidence; email: Evidence }
export type Review = {
  period: string
  accounts: Statements
  messages?: Message
  mode?: Mode
  orders?: Partial<Record<Book, Trace[]>>
  signals?: Entry[]
}
export type Costs = { data: Value; model: Value; notice: Value; infra: Value; existing: Value }
export type Summary = {
  period: string
  capital: number
  complete: number
  plans: Value
  covered: Value
  fees: Value
  pnl: Value
  high: string | null
  low: string | null
  drawdown: Value
  exposure: Value
  breach: string | null
}
export const limit = 999999999999

export class ReviewError extends Error {}
export function requireOk(ok: unknown, message: string): asserts ok {
  if (!ok) throw new ReviewError(message)
}
export function calendar(period: string) {
  requireOk(/^202[5-7]Q[1-4]$/.test(period), '请选择已核对日历内的完整季度。')
  const year = Number(period.slice(0, 4)),
    end = Number(period[5]) * 3
  const days: string[] = []
  for (let i = Date.UTC(year, end - 3, 1); i < Date.UTC(year, end, 1); i += 86400000) {
    const day = new Date(i).toISOString().slice(0, 10)
    if (quoteSession(day) === true) days.push(day)
  }
  return days
}
export function fraction(n: number, d: number) {
  if (!d) return 0
  return Number((BigInt(n) * 20000n + BigInt(d)) / (BigInt(d) * 2n))
}

export function summarize(period: string, statement: Statement): Summary {
  const { capital, rows } = statement
  requireOk(Number.isSafeInteger(capital) && capital > 0 && capital <= limit, '期初本金需要大于零。')
  const days = calendar(period)
  const seen = new Map<string, Closing>()
  let plans = 0,
    covered = 0,
    fees = 0,
    enough = true
  const result: Summary = {
    period,
    capital,
    complete: 0,
    plans: null,
    covered: null,
    fees: null,
    pnl: null,
    high: null,
    low: null,
    drawdown: null,
    exposure: null,
    breach: null,
  }
  for (const row of rows) {
    requireOk(days.includes(row.date) && !seen.has(row.date), '存在重复日期、非开市日或跨季度记录。')
    seen.set(row.date, row)
    for (const n of [row.equity, row.holding, row.fees, row.plans, row.filled])
      requireOk(
        n === null || (Number.isSafeInteger(n) && n >= 0 && n <= limit),
        '金额或数量不在范围内。',
      )
    if (row.plans === null && row.filled === null) enough = false
    else {
      requireOk(
        row.plans !== null && row.filled !== null && row.plans <= 10000 && row.filled <= row.plans,
        '有成交的计划数与全部计划数不符。',
      )
      plans += row.plans
      covered += row.filled
    }
    if (row.equity !== null && row.holding !== null) {
      requireOk(row.holding <= row.equity, '本页不核算借款或杠杆账户。')
      if (row.fees !== null) {
        fees += row.fees
        result.complete++
      }
    }
  }
  if (enough && seen.size === days.length) Object.assign(result, { plans, covered })
  if (result.complete !== days.length) return result
  let peak = capital,
    high = 'OPEN',
    maxLoss = 0,
    maxPeak = capital,
    exposure = 0
  for (const day of days) {
    const row = seen.get(day)!
    const { equity, holding } = row
    if (equity === null || holding === null) throw new ReviewError('记录不全。')
    if (equity > peak) {
      peak = equity
      high = day
    }
    const loss = peak - equity
    if (BigInt(loss) * BigInt(maxPeak) > BigInt(maxLoss) * BigInt(peak)) {
      maxLoss = loss
      maxPeak = peak
      result.high = high
      result.low = day
    }
    if (holding * 100 > equity * 35 && !result.breach) result.breach = day
    exposure = Math.max(exposure, fraction(holding, equity))
  }
  return {
    ...result,
    pnl: seen.get(days.at(-1)!)!.equity! - capital,
    fees,
    drawdown: fraction(maxLoss, maxPeak),
    exposure,
  }
}

export function outlay(costs: Costs) {
  const list = [costs.data, costs.model, costs.notice, costs.infra]
  if (!list.every(n => n !== null && Number.isSafeInteger(n) && n >= 0 && n <= limit)) return null
  const total = (list as number[]).reduce((s, n) => s + n, 0)
  return total > limit ? null : total
}

export function versus(
  subject: Summary,
  base: Summary | undefined,
  additional: Value,
  sameBasis: boolean,
) {
  const comparable =
    sameBasis === true &&
    base &&
    subject.period === base.period &&
    subject.capital === base.capital &&
    !base.breach &&
    !subject.breach
  const gap = comparable && subject.pnl !== null && base.pnl !== null ? subject.pnl - base.pnl : null
  return {
    gap,
    increment:
      gap !== null &&
      additional !== null &&
      Number.isSafeInteger(additional) &&
      additional >= 0 &&
      additional <= limit
        ? gap - additional
        : null,
  }
}
export function report(review: Review, costs: Costs, basis: boolean) {
  const raw = review.accounts
  const base = raw.BASE && summarize(review.period, raw.BASE)
  const additional = outlay(costs)
  return books.map(book => {
    const record = raw[book]
    const data = record ? summarize(review.period, record) : undefined
    const diff =
      data && book !== 'BASE' ? versus(data, base, additional, basis) : { gap: null, increment: null }
    return { book, data, record, ...diff }
  })
}
