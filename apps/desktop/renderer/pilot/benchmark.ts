// Task-level reconstruction from admitted events, never from the Python scores.
import tape from '../../../../docs/evidence/p2/benchmark.json'

export const pairs = [
  ['openai', 'deepseek'],
  ['openai', 'qwen'],
  ['deepseek', 'qwen'],
] as const
export type Channel = (typeof pairs)[number][number]
export const names = { openai: '甲 · OpenAI', deepseek: '乙 · DeepSeek', qwen: '丙 · 通义千问' }
const fees = { openai: 2, deepseek: 3, qwen: 4 }
export const stops = [0, 5, 10, 15, 20] as const
export type Stop = (typeof stops)[number]
export const options = ['baseline', 'exposed', 'second', 'disjoint'] as const
export type Scenario = (typeof options)[number]
export const reasons = {
  absent: '未见回执',
  timely: '按时',
  late: '迟交',
  conflict: '回执冲突',
  cut: '缺少终态',
  envelope: '协议或版本不符',
  usage: '用量不符',
  identity: '任务错配',
  answer: '答卷格式不符',
}
export const causes: Record<string, string> = {
  summary: '先看摘要',
  budget: '额外预算',
  material: '额外资料',
}

export type Cell = {
  state: keyof typeof reasons
  seconds: number | null
  answer: number | null
  cause: string
  tokens: number | null
  fee: number | null
  copies: number
  observed: number[]
  last: number | null
}
export type Row = {
  number: number
  expected: number
  facts?: number[]
  sides: [Cell, Cell]
  reviewer?: Cell
}

export function absent(): Cell {
  return {
    state: 'absent',
    seconds: null,
    answer: null,
    cause: '',
    tokens: null,
    fee: null,
    copies: 0,
    observed: [],
    last: null,
  }
}

function inspect(p: Channel, n: number, role: 'lead' | 'reviewer', stop: Stop, mode: Scenario): Cell {
  const start = (n - 1) * 60
  if (mode === 'disjoint' && ((p === 'openai' && n > 10) || (p === 'deepseek' && n <= 10)))
    return absent()
  const visible = tape.events
    .filter(e => e.channel === p && e.number === n && e.role === role && start + e.seconds <= stop * 60)
    .sort((a, b) => a.seconds - b.seconds || a.stamp - b.stamp)
  const first = visible[0]
  if (!first) return absent()
  const marks = new Map(visible.map(e => [e.stamp, e.tokens]))
  const extra = {
    seconds: first.seconds,
    copies: visible.length - marks.size,
    last: visible.at(-1)!.seconds,
  }
  if (marks.size > 1)
    return {
      ...absent(),
      ...extra,
      state: 'conflict',
      observed: [...marks.values()].filter((v): v is number => v !== null),
    }
  const state = first.state === 'ok' ? (first.seconds < 60 ? 'timely' : 'late') : first.state
  if (!Object.hasOwn(reasons, state)) throw Error('未登记的回执类型')
  const cause =
    mode === 'exposed'
      ? tape.exposures
          .filter(e => e.channel === p && e.start <= start + first.seconds && e.end > start)
          .map(e => e.cause)
          .sort()
          .join('+')
      : ''
  return {
    ...extra,
    state: state as Cell['state'],
    cause,
    answer: first.answer,
    tokens: first.tokens,
    fee: first.tokens === null ? null : fees[p],
    observed: [],
  }
}

export function reconstruct(pair: number, mode: Scenario, stop: Stop): Row[] {
  if (
    !Number.isInteger(pair) ||
    !pairs[pair] ||
    !stops.includes(stop) ||
    !options.includes(mode) ||
    (mode === 'disjoint' && pair !== 0)
  )
    throw Error('不在登记范围内')
  const [a, b] = pairs[pair]
  return tape.facts.slice(0, stop).map(([income, expense], i) => {
    const n = i + 1
    const row: Row = {
      number: n,
      expected: income - expense,
      facts: [income, expense],
      sides: [inspect(a, n, 'lead', stop, mode), inspect(b, n, 'lead', stop, mode)],
    }
    if (mode === 'second' && a === 'openai' && n === 2)
      row.reviewer = inspect(a, n, 'reviewer', stop, mode)
    return row
  })
}

export function portion(n: number, d: number): string {
  if (!d) return '—'
  const scaled = Math.floor((n * 20000 + d) / (2 * d))
  return Math.floor(scaled / 100) + '.' + String(scaled % 100).padStart(2, '0') + '%'
}

export function included(r: Row) {
  return r.sides.every(c => c.state === 'timely' && !c.cause)
}

export function category(r: Row) {
  if (!r.sides.every(c => c.state === 'timely')) return 'unavailable'
  if (!included(r)) return 'excluded'
  return r.sides.every(c => c.answer === r.expected)
    ? 'both'
    : r.sides[0].answer === r.expected
      ? 'left'
      : r.sides[1].answer === r.expected
        ? 'right'
        : 'neither'
}

export function meters(rows: Row[], i: 0 | 1) {
  return rows.flatMap(r => (i === 0 && r.reviewer ? [r.sides[i], r.reviewer] : [r.sides[i]]))
}

function sum(rows: Row[], i: 0 | 1) {
  const bill = meters(rows, i)
  const n = (accept: (c: Cell, r: Row) => boolean) => rows.filter(r => accept(r.sides[i], r)).length
  const timely = n(c => c.state === 'timely'),
    late = n(c => c.state === 'late'),
    absent = n(c => c.state === 'absent')
  return {
    timely,
    late,
    absent,
    invalid: rows.length - timely - late - absent,
    affected: n(c => !!c.cause),
    correct: n((c, r) => included(r) && c.answer === r.expected),
    usable: n((c, r) => c.state === 'timely' && !c.cause && c.answer === r.expected),
    wrong: n((c, r) => c.answer !== null && c.answer !== r.expected),
    tokens: bill.reduce((z, c) => z + (c.tokens ?? 0), 0),
    fees: bill.reduce((z, c) => z + (c.fee ?? 0), 0),
    unknown: bill.filter(c => c.tokens === null || c.fee === null).length,
    copies: bill.reduce((z, c) => z + c.copies, 0),
  }
}

// Pascal's rule, with at most twenty discordant pairs. Integer arithmetic is exact.
function exact(a: number, b: number) {
  if (!a && !b) return null
  let line = [1]
  for (let i = 1; i <= a + b; i++) {
    line = Array.from({ length: i + 1 }, (_, j) => (line[j - 1] ?? 0) + (line[j] ?? 0))
  }
  const total = (r: number[]) => r.reduce((s, n) => s + n, 0)
  const upper = total(line),
    tail = total(line.slice(0, Math.min(a, b) + 1))
  return [Math.min(upper, 2 * tail), upper]
}

export function summarize(rows: Row[]) {
  if (rows.length > 20 || rows.some((r, i) => r.number !== i + 1)) throw Error('题号必须连续')
  const tally = rows.map(category)
  const outcomes = ['both', 'left', 'right', 'neither'].map(k => tally.filter(t => t === k).length)
  const common = outcomes.reduce((z, n) => z + n, 0)
  return {
    common,
    excluded: tally.filter(t => t === 'excluded').length,
    outcomes,
    tail: exact(outcomes[1], outcomes[2]),
    review: common >= 17 && outcomes[1] + outcomes[2] >= 8,
    left: sum(rows, 0),
    right: sum(rows, 1),
  }
}
