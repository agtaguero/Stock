import type { IncomeReview } from '@stock/contracts'
import { units, type Filing } from './incomePair'

const fields = [
  'actual',
  'announced',
  'industry',
  'update',
  'total',
  'parent',
  'minority',
  'basic',
  'diluted',
  'residual',
] as const

// Report dates, currencies, scopes and numbers were validated by the local service.
// Reject a changed transport shape here before replacing either file in the UI.
function filing(value: unknown): value is Filing {
  if (value === null || typeof value !== 'object') return false
  const row = value as Partial<Filing>
  return (
    Number.isSafeInteger(row.line) &&
    Number.isSafeInteger(row.report) &&
    typeof row.symbol === 'string' &&
    typeof row.period === 'string' &&
    (row.profit_unit == null ||
      (typeof row.profit_unit === 'string' && Object.hasOwn(units, row.profit_unit))) &&
    (row.eps_unit == null || row.eps_unit === '元/股') &&
    fields.every(key => row[key] === null || typeof row[key] === 'string')
  )
}

function report(value: unknown): value is IncomeReview {
  if (value === null || typeof value !== 'object') return false
  const data = value as Partial<IncomeReview>
  return (
    (data.format === 'csv' || data.format === 'json' || data.format === 'disclosure') &&
    typeof data.duplicates === 'number' &&
    Number.isSafeInteger(data.duplicates) &&
    data.duplicates >= 0 &&
    Array.isArray(data.entries) &&
    data.entries.length > 0 &&
    data.entries.length + data.duplicates <= 2000 &&
    data.entries.every(filing)
  )
}

export function decodeIncomeReply(encoded: string): IncomeReview {
  // A parser exception can quote the body. Never expose it in the error banner.
  if (typeof encoded === 'string') {
    try {
      const value: unknown = JSON.parse(encoded)
      if (report(value)) return value
    } catch {
      // Use the same message for malformed JSON and invalid response shapes.
    }
  }
  throw new Error('本机利润表响应无效，请重新核对。')
}

export async function readIncome(file: File, alive: { current: boolean }) {
  if (!alive.current) return
  if (file.size === 0 || file.size > 4194304) throw new Error('请选择非空且不超过 4 MiB 的利润表。')
  const data = new Uint8Array(await file.arrayBuffer())
  if (!alive.current) return
  const encoded = await window.guanchao.incomeReview(data)
  if (alive.current) return decodeIncomeReply(encoded)
}
