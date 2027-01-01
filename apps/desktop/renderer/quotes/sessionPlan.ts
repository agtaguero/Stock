// Calendar dates in Shanghai. No clock, network, prices or market-status inference.
import { publishedQuoteYear, quoteSession } from '@stock/contracts'

const DAY = 86400000
const monday = (d: string) => (new Date(d).getUTCDay() + 6) % 7
export function shiftDay(d: string, n: number) {
  return new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10)
}
export function validDay(date: string) {
  return (
    /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(Date.parse(date)) && shiftDay(date, 0) === date
  )
}
export function planned(date: string) {
  return validDay(date) && publishedQuoteYear(date) ? quoteSession(date) : null
}
export function nearby(day: string, step: 1 | -1) {
  if (planned(day) === null) return null
  for (let n = 1; n <= 16; n++) {
    const d = shiftDay(day, step * n)
    const v = planned(d)
    if (v === null) break
    if (v) return d
  }
  return null
}

export function threeWeeks(day: string) {
  if (!validDay(day) || day < '0001-01-22' || day > '9999-12-10') return []
  const start = shiftDay(day, -7 - monday(day))
  return Array.from({ length: 21 }, (_, i) => shiftDay(start, i))
}

export function ends(day: string) {
  const open = planned(day)
  const next = open ? nearby(day, 1) : null
  // At the final coverage boundary a later calendar period may be unknown.
  // Do not infer the next opening from weekdays outside published coverage.
  const quarter = (d: string) => d.slice(0, 4) + '-' + Math.floor((Number(d.slice(5, 7)) - 1) / 3)
  const sameWeek = (a: string, b: string) => shiftDay(a, -monday(a)) === shiftDay(b, -monday(b))
  const flag = (fn: (d: string) => string) =>
    open === false ? false : next ? fn(day) !== fn(next) : null
  return {
    open,
    week: open === false ? false : next ? !sameWeek(day, next) : null,
    month: flag(d => d.slice(0, 7)),
    quarter: flag(quarter),
    year: flag(d => d.slice(0, 4)),
  }
}

// Count scheduled sessions strictly between the returned day and the local
// calendar day. Today is never assumed complete, even late in the evening.
export function lagSessions(last: string, today: string) {
  if (last > today || planned(last) !== true || planned(today) === null) return null
  if (last === today) return 0
  let total = 0
  for (let d = shiftDay(last, 1); d < today; d = shiftDay(d, 1)) {
    const open = planned(d)
    if (open === null) return null
    if (open) total++
  }
  return total
}
