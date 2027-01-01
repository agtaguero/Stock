import { quoteSession, longSession, type DailyHistory, type LongHistory } from '@stock/contracts'
import { longCutoff } from './longHistory'
import { historyCutoff } from './session'

export type Step = 'day' | 'week' | 'month'
export type Series = DailyHistory | LongHistory
type Bar = DailyHistory['bars'][number]
type Prices = Omit<Bar, 'date'>
export type Bin = {
  start: string
  end: string
  openDays: number
  observed: number
  unknown: number
  outside: number
  pending: number
  missing: string[]
  names: string[]
  prices: Prices | null
}
const day = 86_400_000
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)
function start(ms: number, kind: Step) {
  const d = new Date(ms)
  if (kind === 'day') return ms
  if (kind === 'week') return ms - day * ((d.getUTCDay() + 6) % 7)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)
}
function next(ms: number, kind: Step) {
  const d = new Date(ms)
  return kind === 'month'
    ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)
    : ms + day * (kind === 'week' ? 7 : 1)
}

function validate(b: Bar, scale: number) {
  const stamp = Date.parse(b.date)
  return (
    /^\d{4}-\d\d-\d\d$/.test(b.date) &&
    Number.isFinite(stamp) &&
    iso(stamp) === b.date &&
    [b.open, b.high, b.low, b.last].every(
      x => typeof x === 'number' && x > 0 && x < 1e9 && Math.round(x * scale) / scale === x,
    ) &&
    b.high >= Math.max(b.open, b.last) &&
    b.low <= Math.min(b.open, b.last)
  )
}

// A week or month is usable only with all of its confirmed exchange sessions.
// A missing observation, a clipped first interval and an open period stay distinct.
export function buckets(current: Series, other: Series | undefined, kind: Step) {
  if (
    !['day', 'week', 'month'].includes(kind) ||
    (current.kind === 'long'
      ? other && other.kind !== 'long'
      : current.kind === other?.kind || other?.kind === 'long')
  )
    throw Error('历史周期或标的无效')
  const before =
    current.kind === 'long'
      ? longCutoff(current, other?.kind === 'long' ? other : undefined)
      : historyCutoff(current, other?.kind === 'long' ? undefined : other)
  const isSession = current.kind === 'long' ? longSession : quoteSession
  const rows = new Map<string, Bar>()
  let ignored = 0,
    outsideCalendar = 0
  let previous: string | undefined
  for (const b of current.bars) {
    if (
      (current.kind !== 'long' && !validate(b, current.kind === 'index' ? 1000 : 100)) ||
      (previous !== undefined && b.date >= previous)
    )
      throw Error('历史日期顺序或价格有误')
    previous = b.date
    if (b.date >= before) ignored++
    else if (isSession(b.date) !== true) outsideCalendar++
    else rows.set(b.date, b)
  }
  const dates = [...rows.keys()].reverse()
  const first = dates[0],
    last = dates.at(-1)
  const bins: Bin[] = []
  if (first && last) {
    const stop = Date.parse(last)
    for (let p = start(Date.parse(first), kind); p <= stop; p = next(p, kind)) {
      const until = next(p, kind)
      const bin: Bin = {
        start: iso(p),
        end: iso(until - day),
        openDays: 0,
        unknown: 0,
        outside: 0,
        pending: 0,
        observed: 0,
        missing: [],
        names: [],
        prices: null,
      }
      const present: Bar[] = []
      for (let t = p; t < until; t += day) {
        const d = iso(t)
        const open = isSession(d)
        if (open === null) {
          bin.unknown++
          continue
        }
        if (!open) continue
        bin.openDays++
        const row = rows.get(d)
        if (d >= before) bin.pending++
        else if (d < first) bin.outside++
        else if (!row) bin.missing.push(d)
        else {
          present.push(row)
          bin.names.push(d)
        }
      }
      if (!bin.openDays && !bin.unknown) continue
      bin.observed = present.length
      if (!bin.unknown && bin.openDays > 0 && present.length === bin.openDays) {
        bin.prices = {
          open: present[0]!.open,
          last: present.at(-1)!.last,
          high: Math.max(...present.map(b => b.high)),
          low: Math.min(...present.map(b => b.low)),
        }
      }
      bins.push(bin)
    }
  }
  return {
    before,
    first,
    last,
    ignored,
    outsideCalendar,
    bins,
    drawn: bins.filter(b => b.prices).length,
    days: dates.length,
  }
}

export function pageBounds(total: number, cursor: number, width: number) {
  if (
    ![total, cursor, width].every(Number.isSafeInteger) ||
    total < 1 ||
    cursor < 0 ||
    cursor >= total ||
    width < 1
  )
    throw Error('位置无效')
  const offset = Math.floor((total - 1 - cursor) / width)
  const end = total - offset * width
  return { start: Math.max(0, end - width), end }
}
