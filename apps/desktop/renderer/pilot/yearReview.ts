// D review from the four input tables. This module never imports the Python result.
// Compute ratios by integer cross products, the exact sign tail by Pascal's rule
// and the cumulative fall by scanning the path backwards.
import { quoteSession } from '@stock/contracts'
import { dailyRows, type Observation } from '../quotes/dailyRows'
import { BarFileError } from '../quotes/barFile'

type Table = ReturnType<typeof dailyRows>
export const stages = ['inspection', 'development', 'reserved'] as const
export type StageName = (typeof stages)[number]
export const rates = ['B1', 'B2', '三只等权', '指定对照']
export const reasons = {
  'signal-missing': '信号日缺行',
  'signal-halted': '信号日停牌',
  'signal-prior': '信号日缺前收',
  'open-missing': '入场日缺行',
  'open-halted': '入场日停牌',
  'open-basis': '入场前收待核',
  'open-fixed': '入场日单一价',
  'open-volume': '入场日成交量不足',
  'close-missing': '退出日缺行',
  'close-halted': '退出日停牌',
  'close-basis': '退出前收待核',
  'close-fixed': '退出日单一价',
  'close-volume': '退出日成交量不足',
} as const
type Issue = keyof typeof reasons | ''
export type YearRow = { days: string[]; picks: string[] | null; issue: Issue; gross: string[] | null }
const cost = 250000n
const ratio = 100000000n
const slots = ['候选一', '候选二', '候选三', '指定对照']
const example = ['Q01', 'Q02', 'Q03', 'REF']

export function nearest(value: bigint, denominator: bigint) {
  if (denominator <= 0n) throw new RangeError('分母须为正')
  const rest = value % denominator
  const abs = rest < 0n ? -rest : rest
  return value / denominator + (abs * 2n >= denominator ? (value < 0n ? -1n : 1n) : 0n)
}

// A choice can only depend on the first three signal-day rows.
function choose(signal: { symbol: string; bar: Observation | undefined }[]) {
  if (signal.length !== 3 || signal.some(x => !x.bar || x.bar.halted || x.bar.pre === null)) return null
  const compare = (a: number, b: number) => {
    const l = signal[a].bar!,
      r = signal[b].bar!
    return BigInt(l.last) * BigInt(r.pre!) - BigInt(r.last) * BigInt(l.pre!)
  }
  let high = 0,
    low = 0
  // Already sorted by stable identity. Do not reverse the order of ties.
  for (let i = 1; i < 3; i++) {
    if (compare(i, high) > 0n) high = i
    if (compare(i, low) < 0n) low = i
  }
  return [signal[high].symbol, signal[low].symbol]
}

function blocker(bars: (Observation | undefined)[][]): Issue {
  for (let d = 0; d < 3; d++) {
    const label = (['signal', 'open', 'close'] as const)[d]
    const today = bars[d]
    if (today.includes(undefined)) return `${label}-missing`
    if (today.some(x => x!.halted)) return `${label}-halted`
    if (label === 'signal') {
      if (today.some(x => x!.pre === null)) return 'signal-prior'
      continue
    }
    if (today.some((x, j) => x!.pre !== bars[d - 1][j]!.last)) return `${label}-basis`
    if (today.some(x => x!.low === x!.high)) return `${label}-fixed`
    if (today.some(x => BigInt(x!.volume) < 10000n)) return `${label}-volume`
  }
  return ''
}

function windowReview(days: string[], tables: Table[]): YearRow {
  const picks = choose(tables.slice(0, 3).map(t => ({ symbol: t.symbol, bar: t.entries.get(days[0]) })))
  const bars = days.map(d => tables.map(t => t.entries.get(d)))
  const issue = blocker(bars)
  if (issue) return { days, picks, issue, gross: null }
  if (!picks) throw Error('信号缺失')
  const changes = tables.map((_, i) => {
    const start = BigInt(bars[1][i]!.open)
    return nearest((BigInt(bars[2][i]!.last) - start) * ratio, start)
  })
  const gross = picks.map(id => changes[tables.findIndex(r => r.symbol === id)])
  gross.push(nearest(changes[0] + changes[1] + changes[2], 3n), changes[3])
  return { days, picks, issue, gross: gross.map(String) }
}

export function signCheck(values: bigint[], ready: boolean | null) {
  let edge = 0n,
    wins = 0,
    ties = 0
  let paths = [1n]
  for (const v of values) {
    edge += v
    if (v === 0n) {
      ties++
      continue
    }
    if (v > 0n) wins++
    paths = Array.from({ length: paths.length + 1 }, (_, i) => (paths[i - 1] ?? 0n) + (paths[i] ?? 0n))
  }
  const sum = (parts: bigint[]) => parts.reduce((a, v) => a + v, 0n)
  const tail = sum(paths.slice(wins)),
    space = sum(paths)
  const within = 40n * tail <= space
  const status =
    ready === null ? 'reference' : !ready ? 'short' : edge <= 0n ? 'failed' : within ? 'met' : 'weak'
  return { wins, ties, edge: String(edge), tail: String(tail), space: String(space), within, status }
}

function curve(raw: bigint[]) {
  let gross = 0n,
    net = 0n,
    stress = 0n
  const trace = [0n]
  for (const value of raw) {
    gross += value
    net += value - cost
    stress += value - 2n * cost
    trace.push(net)
  }
  let trough = net,
    fall = 0n
  for (const mark of trace.reverse()) {
    if (mark < trough) trough = mark
    if (mark - trough > fall) fall = mark - trough
  }
  return { gross: String(gross), net: String(net), stress: String(stress), fall: String(fall) }
}

export function measure(rows: YearRow[], ready: boolean | null = null) {
  const all = rows.flatMap(r => (r.gross ? [r.gross.map(x => BigInt(x))] : []))
  const lines = rates.map((_, i) => curve(all.map(v => v[i])))
  const checks = [0, 1].map(i =>
    signCheck(
      all.map(v => v[i] - v[3]),
      ready,
    ),
  )
  return { groups: rows.length, valid: all.length, lines, checks }
}
export type YearStats = ReturnType<typeof measure>

function calendar() {
  const groups: Record<StageName, string[]> = { inspection: [], development: [], reserved: [] }
  for (let d = Date.UTC(2025, 0, 1); d < Date.UTC(2027, 0, 1); d += 86400000) {
    const s = new Date(d).toISOString().slice(0, 10)
    const open = quoteSession(s)
    if (open === null) throw new BarFileError('当前日历未覆盖两个年度。')
    if (open) groups[s < '2025-07' ? 'inspection' : s < '2026' ? 'development' : 'reserved'].push(s)
  }
  return groups
}

export function annualDates(): readonly string[] {
  return calendar().reserved
}

function stage(stage: StageName, sessions: string[], tables: Table[]) {
  const rows: YearRow[] = []
  const todo = [...sessions]
  while (todo.length >= 3) rows.push(windowReview(todo.splice(0, 3), tables))
  const quarters =
    stage === 'reserved'
      ? [1, 2, 3, 4].map(k =>
          measure(rows.filter(r => Math.ceil(Number(r.days[0].slice(5, 7)) / 3) === k)),
        )
      : []
  const ready =
    quarters.length === 0
      ? null
      : rows.filter(r => r.gross).length >= 60 && Math.min(...quarters.map(q => q.valid)) >= 10
  return { stage, rows, unused: todo, quarters, all: measure(rows, ready) }
}

export function inspectYear(inputs: Uint8Array[]) {
  if (inputs.length !== 4) throw new BarFileError('须分别选择三只候选和一个对照。')
  const parsed = inputs.map((bytes, i) => {
    try {
      return dailyRows(bytes, { mode: 'year' })
    } catch (error) {
      throw new BarFileError(
        slots[i] + ' · ' + (error instanceof BarFileError ? error.message : '文件无法读取。'),
      )
    }
  })
  const names = parsed.map(f => f.symbol)
  if (new Set(names).size !== 4) throw new BarFileError('四张表须为四个不同标的。')
  if (
    names.some(n => example.includes(n)) &&
    (!names.every(n => example.includes(n)) || names[3] !== 'REF')
  )
    throw new BarFileError('匿名示例须为 Q01、Q02、Q03 和指定对照 REF，不能与股票代码混用。')
  const tables = parsed.slice(0, 3).sort((a, b) => (a.symbol < b.symbol ? -1 : 1))
  tables.push(parsed[3])
  const groups = calendar()
  const report = {
    version: 'B-YEAR/1',
    names: tables.map(t => t.symbol),
    stages: stages.map(s => stage(s, groups[s], tables)),
  }
  return { report, tables }
}
export type YearReview = ReturnType<typeof inspectYear>
