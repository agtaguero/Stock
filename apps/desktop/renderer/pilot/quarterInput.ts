// Anonymous per-account closes plus an optional, independently reconciled expense ledger.
import { amount } from './projectLedger'
import {
  books,
  calendar,
  requireOk,
  ReviewError,
  summarize,
  limit,
  type Book,
  type Closing,
  type Costs,
  type Statements,
  type Review,
} from './quarterLedger'

export const header = 'period,day,book,equity_yuan,holding_yuan,fee_yuan,plans,filled'
export const costHeader = 'period,item,revision,category,amount_yuan'
export const categories = ['data', 'model', 'notice', 'infra', 'existing'] as const
export const unknown: Costs = { data: null, model: null, notice: null, infra: null, existing: null }
export const maxBytes = 256 * 1024
type Category = keyof Costs
type Expense = { rev: number; key: Category; fen: number | null }
type Group = { capital: number | null; rows: Closing[]; dates: Set<string> }

function table(raw: Uint8Array, title: string, max: number) {
  requireOk(raw.byteLength > 0 && raw.byteLength <= maxBytes, '单份 CSV 须非空且不超过 256 KiB。')
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(raw)
  } catch {
    throw new ReviewError('请用 UTF-8 编码保存 CSV。')
  }
  text = text.replaceAll('\r\n', '\n').replace(/\n$/, '')
  requireOk(!/[^a-zA-Z0-9_,.\n-]/.test(text), '文件含规定范围外的字符。请只填日期、匿名代号与数值。')
  const lines = text.split('\n', max + 2)
  requireOk(lines.length > 1 && lines.length <= max + 1, '文件为空或超过 ' + max + ' 行数据。')
  requireOk(lines[0] === title, '请使用对应的 CSV 表头，列顺序不变。')
  const width = title.split(',').length
  return lines.slice(1).map((line, i) => {
    const cells = line.split(',', width + 1)
    requireOk(cells.length === width, '第 ' + (i + 2) + ' 行列数不符或为空行。')
    return cells
  })
}

function readAmount(value: string, row: number) {
  if (value === '') return null
  const n = amount(value)
  requireOk(n !== null, '第 ' + row + ' 行金额格式不符。请用非负元数，最多两位小数。')
  return n
}

function count(value: string, row: number) {
  if (value === '') return null
  requireOk(/^(0|[1-9][0-9]{0,3}|10000)$/.test(value), '第 ' + row + ' 行需要 0 到 10000 的计划数。')
  return Number(value)
}

export function decodeAccounts(raw: Uint8Array): Review {
  const rows = table(raw, header, 720)
  const period = rows[0][0]
  const allowed = new Set(calendar(period))
  const groups = new Map<Book, Group>()
  for (const [index, [q, day, key, net, holding, fee, plans, filled]] of rows.entries()) {
    const n = index + 2
    requireOk(q === period, '请把不同季度分开复盘。')
    requireOk(books.includes(key as Book), '第 ' + n + ' 行账户代号不在模板内。')
    const book = key as Book
    const group: Group = groups.get(book) ?? { capital: null, rows: [], dates: new Set() }
    requireOk(!group.dates.has(day), '第 ' + n + ' 行账户及日期重复。')
    group.dates.add(day)
    if (day === 'OPEN') {
      group.capital = readAmount(net, n)
      requireOk(
        group.capital !== null && group.capital > 0 && ![holding, fee, plans, filled].some(Boolean),
        '第 ' + n + ' 行期初只填正数本金。',
      )
    } else {
      requireOk(allowed.has(day), '第 ' + n + ' 行日期不在本季开市日中。')
      group.rows.push({
        date: day,
        equity: readAmount(net, n),
        holding: readAmount(holding, n),
        fees: readAmount(fee, n),
        plans: count(plans, n),
        filled: count(filled, n),
      })
    }
    groups.set(book, group)
  }
  const accounts: Statements = {}
  for (const [book, g] of groups) {
    requireOk(g.capital !== null, '每个账户必须有一行 OPEN 期初本金。')
    const record = { capital: g.capital, rows: g.rows.sort((a, b) => (a.date < b.date ? -1 : 1)) }
    summarize(period, record)
    accounts[book] = record
  }
  return { period, accounts }
}

export function decodeCosts(raw: Uint8Array, period: string) {
  calendar(period)
  const rows = table(raw, costHeader, 300)
  const ledger = new Map<string, Map<number, Expense>>()
  let duplicates = 0
  for (const [i, [q, id, rev, key, value]] of rows.entries()) {
    const line = i + 2
    requireOk(q === period, '开销表和账户表的季度不一致。')
    requireOk(
      id !== 'X000' &&
        /^X[0-9]{3}$/.test(id) &&
        /^[1-9][0-9]?$/.test(rev) &&
        categories.includes(key as Category),
      '第 ' + line + ' 行需要匿名项目号、修订号和规定类别。',
    )
    const item = ledger.get(id) ?? new Map<number, Expense>()
    const fen = readAmount(value, line)
    const existing = item.get(Number(rev))
    if (existing) {
      requireOk(existing.fen === fen && existing.key === key, '同一开销修订出现冲突。')
      duplicates++
    } else item.set(Number(rev), { rev: Number(rev), key: key as Category, fen })
    ledger.set(id, item)
  }
  let corrected = 0
  const costs: Costs = { ...unknown }
  const missing = new Set<Category>()
  for (const revisions of ledger.values()) {
    const last = revisions.get(revisions.size)
    requireOk(last && Math.max(...revisions.keys()) === revisions.size, '开销修订必须从 1 连续递增。')
    requireOk(
      [...revisions.values()].every(x => x.key === last.key),
      '同一笔开销不能跨类别重复申报。',
    )
    if (last.rev > 1) corrected++
    if (last.fen === null) missing.add(last.key)
    else costs[last.key] = (costs[last.key] ?? 0) + last.fen
  }
  for (const k of missing) costs[k] = null
  let total = 0
  for (const key of categories) {
    const value = costs[key] ?? 0
    requireOk(value <= limit, '单类金额超出上限。')
    if (key !== 'existing') total += value
  }
  requireOk(total <= limit, '新增开销合计超出上限。')
  return { costs, items: ledger.size, corrected, duplicates }
}

export function beforeQuarter(period: string, stamp: string) {
  if (!/^202[5-7]Q[1-4]$/.test(period) || !/^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/.test(stamp)) return false
  const ms = Date.parse(stamp + 'T00:00:00Z')
  return (
    Number.isFinite(ms) &&
    new Date(ms).toISOString().slice(0, 10) === stamp &&
    ms < Date.UTC(Number(period.slice(0, 4)), Number(period[5]) * 3 - 3, 1)
  )
}
export async function loadFile(file: File) {
  requireOk(
    file.size > 0 && file.size <= maxBytes && /\.csv$/i.test(file.name),
    '请选择一份非空 CSV，最大 256 KiB。',
  )
  return new Uint8Array(await file.arrayBuffer())
}

export function finished(period: string, now: number) {
  if (!/^202[5-7]Q[1-4]$/.test(period) || !Number.isFinite(now)) return false
  return now + 8 * 3600_000 >= Date.UTC(Number(period.slice(0, 4)), Number(period[5]) * 3, 1)
}
