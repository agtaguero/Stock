import {
  quoteSession,
  shanghaiStamp,
  type FileDays,
  type OnlineQuote,
  type OriginDay,
  type FactorDay,
} from '@stock/contracts'

export type RawDays = Extract<FileDays, { file: 'origin' }>
export type AdjustmentDays = Extract<FileDays, { file: 'factor' }>
type Match = 'same' | 'different' | 'missing'
type WithClose = 'missing' | 'same' | 'different' | 'rounds' | 'apart'

export interface CheckDay {
  day: OriginDay
  previous: OriginDay | null
  expectedDate: string | null
  before: FactorDay | null
  at: FactorDay | null
  reference: Match
  ratio: WithClose
  adjusted: number | null
  sameDate: Match
  comparedClose: number | null
}

function previousSession(date: string): string | null {
  for (let t = Date.parse(date) - 86400000; t >= Date.UTC(2025, 0, 1); t -= 86400000) {
    const d = new Date(t).toISOString().slice(0, 10)
    const s = quoteSession(d)
    if (s === true) return d
    if (s === null) break
  }
  return null
}

function fixed(f: string) {
  if (!/^\d{1,10}(?:\.\d{1,12})?$/.test(f)) throw Error('因子格式错误')
  const [whole, part = ''] = f.split('.')
  const n = BigInt(whole + part.padEnd(12, '0'))
  if (n <= 0n) throw Error('因子必须为正数')
  return n
}

// Compare the exact ratio before rounding. All three quoted prices in these
// checks have a scale of 10,000. Only the illustrative calculation rounds to fen.
export function ratioResult(prior: number | null, close: number, before: string, at: string) {
  const num = BigInt(close) * fixed(before)
  const den = fixed(at)
  const rounded = ((num + 50n * den) / (100n * den)) * 100n
  const adjusted = rounded > 0n && rounded < 10000000000n ? Number(rounded) : null
  const ratio: WithClose =
    prior === null
      ? 'missing'
      : num === BigInt(prior) * den
        ? 'same'
        : prior === adjusted
          ? 'rounds'
          : 'apart'
  return { adjusted, ratio }
}

function commonPrice(day: OriginDay, quote: OnlineQuote) {
  const line = quote.bars.find(b => b.date === day.date)
  if (!line) return { sameDate: 'missing' as const, comparedClose: null }
  const same =
    day.close / 10000 === line.last &&
    day.open / 10000 === line.open &&
    day.high / 10000 === line.high &&
    day.low / 10000 === line.low
  return { sameDate: same ? ('same' as const) : ('different' as const), comparedClose: line.last }
}

function check(h: FileDays, symbol: string, kind: FileDays['file'], min: number) {
  if (
    h.symbol !== symbol ||
    h.file !== kind ||
    h.source !== 'moneytree' ||
    h.requestedAt < min ||
    h.receivedAt < h.requestedAt ||
    h.checkedAt < h.receivedAt ||
    !h.days.length ||
    h.days.length + h.rejected + h.today + h.earlier !== h.rows ||
    h.days[0].date >= shanghaiStamp(h.requestedAt).slice(0, 10) ||
    !h.days.every(
      (d, i) =>
        d.date >= '2025-01-01' && quoteSession(d.date) === true && (!i || d.date < h.days[i - 1].date),
    )
  )
    throw Error('文件身份、范围或时间不符')
}

export function reviewReferences(quote: OnlineQuote, raw: RawDays, adj?: AdjustmentDays) {
  check(raw, quote.symbol, 'origin', quote.evidence.checkedAt)
  if (adj) check(adj, quote.symbol, 'factor', raw.checkedAt)
  const factors = new Map(adj?.days.map(d => [d.date, d]))
  const dates = new Set(raw.days.map(r => r.date))
  const results: CheckDay[] = raw.days.map((day, i) => {
    const expectedDate = previousSession(day.date)
    const previous = raw.days[i + 1]?.date === expectedDate ? raw.days[i + 1] : null
    const before = previous ? (factors.get(previous.date) ?? null) : null
    const at = factors.get(day.date) ?? null
    const reference =
      day.prior === null || !previous ? 'missing' : day.prior === previous.close ? 'same' : 'different'
    const { adjusted, ratio } =
      previous && before && at
        ? ratioResult(day.prior, previous.close, before.factor, at.factor)
        : { adjusted: null, ratio: 'missing' as const }
    return {
      day,
      expectedDate,
      previous,
      before,
      at,
      reference,
      ratio,
      adjusted,
      ...commonPrice(day, quote),
    }
  })
  const count = <K extends 'sameDate' | 'reference' | 'ratio'>(k: K, value: CheckDay[K]) =>
    results.filter(d => d[k] === value).length
  return {
    results,
    counts: {
      eligible: results.length,
      absent: results.filter(d => d.day.prior === null).length,
      same: count('reference', 'same'),
      different: count('reference', 'different'),
      missing: count('reference', 'missing'),
      aligned: count('sameDate', 'same'),
      mismatch: count('sameDate', 'different'),
      unpaired: count('sameDate', 'missing'),
      onlyQuote: quote.bars.filter(
        b => b.date < shanghaiStamp(quote.evidence.requestedAt).slice(0, 10) && !dates.has(b.date),
      ).length,
      factorDates: results.filter(d => d.at).length,
      factorOnly: adj?.days.filter(d => !dates.has(d.date)).length ?? 0,
      exact: count('ratio', 'same'),
      rounded: count('ratio', 'rounds'),
      apart: count('ratio', 'apart'),
      unchecked: count('ratio', 'missing'),
    },
  }
}

export function amount(n: number | null) {
  if (n === null) return '—'
  const scale = n % 100 === 0 ? 2 : 4
  return (n / 10000).toFixed(scale)
}
