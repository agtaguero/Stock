// One self-reported order. Only its aggregate can enter the existing decision table.
import { CohortIssue, type Entry } from './cohortInput'
import { priceDelta } from './personalActions'
import { editChoice, yuanToFen, type Choice } from './personalInput'
import { seconds } from './viewClock'

export const maxFills = 32
export type FillDraft = { time: string; shares: string; price: string }
export type FillSummary = {
  filled: number
  amount: number
  averageMilli: number
  fee: number | null
  state: 'partial' | 'complete'
}

export class FillIssue extends CohortIssue {
  constructor(
    reason: string,
    readonly field: keyof FillDraft | 'decision' | 'logged' | 'route' | 'ordered' | 'fee',
    readonly index = -1,
  ) {
    super((index < 0 ? '' : '第 ' + (index + 1) + ' 笔 · ') + reason)
  }
}

function time(value: string, target: number | 'decision' | 'logged') {
  if (typeof value === 'string') {
    try {
      return seconds(value)
    } catch (error) {
      if (!(error instanceof CohortIssue)) throw error
    }
  }
  throw new FillIssue(
    '时间请填当日 09:30:00 至 23:00:00 的时分秒，例如 093122',
    typeof target === 'number' ? 'time' : target,
    typeof target === 'number' ? target : -1,
  )
}

function quantity(value: string, index = -1) {
  if (typeof value === 'string' && /^[1-9][0-9]{0,6}$/.test(value) && Number(value) <= 1_000_000)
    return Number(value)
  throw new FillIssue(
    (index < 0 ? '委托' : '成交') + '股数须为 1 至 1,000,000 的整数',
    index < 0 ? 'ordered' : 'shares',
    index,
  )
}

function money(value: string, index = -1) {
  if (typeof value === 'string' && value) {
    try {
      return Number(yuanToFen(value))
    } catch (error) {
      if (!(error instanceof CohortIssue)) throw error
    }
  }
  throw new FillIssue(
    (index < 0 ? '整单交易费' : '成交单价') + '请按元填写，最多两位小数',
    index < 0 ? 'fee' : 'price',
    index,
  )
}

export function summarizeFills(
  plan: Pick<Entry, 'low' | 'high'>,
  decision: string,
  ordered: string,
  rows: readonly FillDraft[],
  fee = '',
): FillSummary {
  if (!Array.isArray(rows) || !rows.length || rows.length > maxFills)
    throw new CohortIssue('有成交时请填 1 至 ' + maxFills + ' 笔。结果待核或未成交请用直接填写汇总。')
  if (
    !Number.isSafeInteger(plan.low) ||
    !Number.isSafeInteger(plan.high) ||
    plan.low < 10 ||
    plan.high > 1_000_000 ||
    plan.low > plan.high
  )
    throw new CohortIssue('当日价格范围无效，请核对计划')
  const start = time(decision, 'decision')
  const limit = quantity(ordered)
  let previous = start
  let filled = 0
  let amount = 0
  const seen = new Set<string>()
  for (const [i, row] of rows.entries()) {
    const t = time(row?.time, i)
    if (t < start) throw new FillIssue('成交不能早于本人决定', 'time', i)
    if (t < previous) throw new FillIssue('请按成交时刻先后填写，不能早于上一笔', 'time', i)
    const shares = quantity(row.shares, i)
    const price = money(row.price, i)
    if (price < plan.low || price > plan.high)
      throw new FillIssue('每股单价须在当日价格范围内，单位为元', 'price', i)
    const key = [t, shares, price].join('/')
    if (seen.has(key))
      throw new FillIssue('同秒、同股数、同单价，无法判断是否重复。请核实后删除或合并。', 'time', i)
    seen.add(key)
    if (shares > limit - filled) throw new FillIssue('累计成交超出本人委托股数', 'shares', i)
    // Both factors are bounded before multiplication. Never derive a gross amount from a rounded average.
    filled += shares
    amount += shares * price
    if (!Number.isSafeInteger(amount) || amount > 1_000_000_000_000)
      throw new FillIssue('累计成交额超出本页范围', 'price', i)
    previous = t
  }
  const cost = fee === '' ? null : money(fee)
  if (cost !== null && cost > 999_999_999) throw new FillIssue('整单交易费最多 9,999,999.99 元', 'fee')
  return {
    filled,
    amount,
    averageMilli: priceDelta(amount, filled, 0, 1),
    fee: cost,
    state: filled === limit ? 'complete' : 'partial',
  }
}

export function choiceFromFills(
  plan: Entry,
  route: string,
  decision: string,
  logged: string,
  ordered: string,
  rows: readonly FillDraft[],
  fee = '',
): { choice: Choice; summary: FillSummary } {
  if (route !== 'phone' && route !== 'email') throw new FillIssue('请先选择本人实际参考的渠道', 'route')
  const start = time(decision, 'decision')
  if (time(logged, 'logged') < start) throw new FillIssue('记下决定不能早于本人决定', 'logged')
  const summary = summarizeFills(plan, decision, ordered, rows, fee)
  const order = editChoice(plan, route, 'order', decision, logged, ordered)
  if (!order) throw new CohortIssue('请先填齐本人委托')
  const { filled, amount, fee: cost } = summary
  return { choice: { ...order, filled, amount, fee: cost }, summary }
}
