// UI-only calculation, no persistence or bridge. All amounts are signed integer fen.
export const expenseFields = [
  ['data', '数据'],
  ['model', '模型'],
  ['notice', '通知'],
  ['infra', '基础设施'],
] as const
export const accounts = [
  ['team', '团队模拟'],
  ['delay', '延迟对照'],
  ['personal', '本人自记'],
] as const
export type Account = (typeof accounts)[number][0]
export type Expense = (typeof expenseFields)[number][0]
export type Field = Account | Expense | 'capital' | 'benchmark' | 'existing'
export type Inputs = Record<Field, string>
export const empty: Inputs = {
  capital: '',
  team: '',
  delay: '',
  personal: '',
  benchmark: '',
  data: '',
  model: '',
  notice: '',
  infra: '',
  existing: '',
}
export type State = { amounts: Inputs; sameBasis: boolean; noFlow: boolean }

// Reserve blank for unknown. A literal zero is an explicit amount.
export function amount(value: string, signed = false): number | null {
  if (typeof value !== 'string') return null
  const clean = value.trim().replace(/^−/, '-')
  const match = /^([+-]?)([0-9]{1,10})(?:\.([0-9]{1,2}))?$/.exec(clean)
  if (!match || (!signed && match[1] === '-')) return null
  const n = Number(match[2]) * 100 + Number((match[3] ?? '').padEnd(2, '0'))
  return match[1] === '-' && n !== 0 ? -n : n
}

function difference(net: number | null, benchmark: number | null, additional: number | null) {
  const gap = net === null || benchmark === null ? null : net - benchmark
  return { net, gap, increment: gap === null || additional === null ? null : gap - additional }
}
function totals(
  capital: number | null,
  benchmark: number | null,
  additional: number | null,
  existing: number | null,
  accounts: Record<Account, number | null>,
) {
  return {
    capital,
    benchmark,
    additional,
    existing,
    team: difference(accounts.team, benchmark, additional),
    delay: difference(accounts.delay, benchmark, additional),
    personal: difference(accounts.personal, benchmark, additional),
  }
}
// The registered example gives only a total. Do not invent an expense split
// or a personal result. This is independent from the M1 and TEST19 exercises.
export const illustration = totals(20_000_000, 500_000, 150_000, null, {
  team: 800_000,
  delay: 600_000,
  personal: null,
})

export function calculate({ amounts: v, sameBasis, noFlow }: State) {
  const invalid: Field[] = []
  const read = (key: Field, signed = false) => {
    const value = amount(v[key], signed)
    if (value === null && v[key].trim() !== '') invalid.push(key)
    return value
  }
  const initial = read('capital')
  if (initial === 0) invalid.push('capital')
  const capital = initial === 0 ? null : initial
  const pnl = (key: Account | 'benchmark') => {
    const result = read(key, true)
    if (result !== null && capital !== null && result < -capital) {
      invalid.push(key)
      return null
    }
    return result
  }
  const benchmark = pnl('benchmark')
  const book = { team: pnl('team'), delay: pnl('delay'), personal: pnl('personal') }
  const costs = expenseFields.map(([key]) => read(key))
  const additional = costs.every(n => n !== null) ? costs.reduce((sum, n) => sum + n, 0) : null
  const existing = read('existing')
  const comparable = sameBasis === true && noFlow === true && capital !== null && benchmark !== null
  const report = totals(capital, comparable ? benchmark : null, additional, existing, book)
  return { invalid, report, comparable }
}
