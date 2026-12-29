import type { IncomeReview } from '@stock/contracts'

export type Filing = IncomeReview['entries'][number]
export const incomeItems = [
  ['parent', '归母净利润'],
  ['total', '净利润'],
  ['minority', '少数股东损益'],
  ['basic', '基本每股收益'],
  ['diluted', '稀释每股收益'],
] as const
type Field = (typeof incomeItems)[number][0]

export const units = { 元: 1n, 万元: 10000n, 百万元: 1000000n, 亿元: 100000000n }
export type MoneyUnit = keyof typeof units | ''

export function incomeNumber(value: string | null) {
  if (value === null) return '缺项'
  const [integer, fraction] = value.split('.')
  return integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (fraction ? '.' + fraction : '')
}

export function reference(row: Filing, format: IncomeReview['format']) {
  return format === 'json' ? 'JSON 第 ' + row.line + ' 条' : 'CSV 第 ' + row.line + ' 行'
}

export function sameStatement(a: Filing, b: Filing) {
  return (
    a.symbol === b.symbol &&
    a.period === b.period &&
    a.report === b.report &&
    (!a.industry || !b.industry || a.industry === b.industry)
  )
}

export function earlierThan(row: Filing, before: string) {
  return !before || (row.actual !== null && row.actual < before)
}

export function matchingRows(a: Filing, report: IncomeReview, sameFile: boolean, before: string) {
  if (!earlierThan(a, before)) return []
  return report.entries.filter(
    b => (!sameFile || a.line !== b.line) && earlierThan(b, before) && sameStatement(a, b),
  )
}

// The service accepts up to 20 integer and 12 fractional digits. Keep that
// precision even after scaling to yuan and subtracting two signed amounts.
const decimals = 12
function exact(value: string) {
  if (!/^-?[0-9]{1,20}(?:\.[0-9]{1,12})?$/.test(value)) throw new Error('数值精度超出范围')
  const [integer, fraction = ''] = value.split('.')
  return BigInt(integer + fraction.padEnd(decimals, '0'))
}

function decimal(value: bigint) {
  const sign = value < 0n ? '-' : ''
  const text = (value < 0n ? -value : value).toString().padStart(decimals + 1, '0')
  const fraction = text.slice(-decimals).replace(/0+$/, '')
  return sign + text.slice(0, -decimals) + (fraction ? '.' + fraction : '')
}

export interface Comparison {
  field: Field
  title: string
  unit: string
  left: string | null
  right: string | null
  delta: string | null
  reason: string
}

// Per-share figures never inherit a currency multiplier from the profit rows.
export function compareIncome(
  a: Filing,
  b: Filing,
  left: MoneyUnit,
  right: MoneyUnit,
  perShare: boolean,
  invert = false,
): Comparison[] {
  if (!sameStatement(a, b)) throw new Error('无法跨证券、报告期、报表口径或公司类型计算差额')
  left = a.profit_unit ?? left
  right = b.profit_unit ?? right
  perShare = perShare || !!(a.eps_unit && b.eps_unit)
  return incomeItems.map(([field, title]) => {
    const eps = field === 'basic' || field === 'diluted'
    const x = a[field],
      y = b[field]
    const scaleA = eps ? (perShare ? 1n : undefined) : left ? units[left] : undefined
    const scaleB = eps ? (perShare ? 1n : undefined) : right ? units[right] : undefined
    const ready = !!(scaleA && scaleB)
    const first = x !== null && scaleA && scaleB ? exact(x) * scaleA : null
    const second = y !== null && scaleA && scaleB ? exact(y) * scaleB : null
    const reason =
      x === null && y === null
        ? '两边缺项'
        : x === null
          ? 'A 缺项'
          : y === null
            ? 'B 缺项'
            : ready
              ? ''
              : '待确认单位'
    const rawA = first === null ? x : decimal(first)
    const rawB = second === null ? y : decimal(second)
    return {
      field,
      title,
      unit: ready ? (eps ? '元/股' : '元') : '原值',
      left: invert ? rawB : rawA,
      right: invert ? rawA : rawB,
      delta:
        first !== null && second !== null ? decimal(invert ? first - second : second - first) : null,
      reason,
    }
  })
}
