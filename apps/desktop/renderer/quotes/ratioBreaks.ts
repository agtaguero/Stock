import type { LongHistory } from '@stock/contracts'
import { compareLong, type PairDay } from './longHistory'

// The accepted interface holds numbers in [1e-6,1e9). Their shortest
// round-trip decimals have no exponent and at most 22 fractional digits.
// Never divide or round a ratio before a boundary check.
const decimals = 24
const unit = 10n ** BigInt(decimals)
const cent = unit / 100n
const million = 1_000_000n
const fields = ['open', 'high', 'low', 'last'] as const
type Fraction = { top: bigint; bottom: bigint }
function positive(value: string) {
  const [whole, part = ''] = value.split('.')
  return BigInt(whole + part.padEnd(decimals, '0'))
}
function ratio(u: Fraction, v: Fraction) {
  return u.top * v.bottom - v.top * u.bottom
}
function absolute(n: bigint) {
  return n < 0n ? -n : n
}

export function shown(value: Fraction, places: number, sign = false) {
  if (!Number.isInteger(places) || places < 0 || places > 12 || value.bottom <= 0)
    throw Error('无法显示比例。')
  const scale = 10n ** BigInt(places)
  const magnitude = absolute(value.top) * scale
  const whole = (2n * magnitude + value.bottom) / (2n * value.bottom)
  const prefix = value.top < 0n ? '−' : sign && value.top > 0n ? '+' : ''
  if (whole === 0n && magnitude > 0n)
    return (
      (value.top < 0n ? '负，绝对值不足 ' : '正，不足 ') +
      (places ? '0.' + '1'.padStart(places, '0') : '1')
    )
  const text = String(whole / scale) + (places ? '.' + String(whole % scale).padStart(places, '0') : '')
  return (magnitude % value.bottom === 0n ? '' : '≈') + prefix + text
}
type RecordDay =
  | { date: string; type: 'missing'; issue: '原价缺行' | '复权缺行' | '两边缺行' }
  | { date: string; type: 'mixed'; low: Fraction; high: Fraction }
  | { date: string; type: 'ready'; close: Fraction }
function inspect({ date, raw, adjusted }: PairDay): RecordDay {
  if (!raw || !adjusted)
    return { date, type: 'missing', issue: raw ? '复权缺行' : adjusted ? '原价缺行' : '两边缺行' }
  const ratios = fields.map(key => ({
    top: positive(String(adjusted[key])),
    bottom: positive(String(raw[key])),
  }))
  let low = ratios[0],
    high = low
  for (const f of ratios) {
    if (ratio(f, low) < 0n) low = f
    if (ratio(f, high) > 0n) high = f
  }
  if (ratio(high, low) * 100_000_000n > low.top * high.bottom) return { date, type: 'mixed', low, high }
  return { date, type: 'ready', close: ratios[3] }
}
type ValidDay = Extract<RecordDay, { type: 'ready' }>
export type Comparable = {
  earlier: ValidDay
  later: ValidDay
  type: 'rise' | 'fall' | 'near'
  ppm: Fraction
  implied: Fraction
  equivalent: Fraction
}
export type Boundary = Comparable | { earlier: RecordDay; later: RecordDay; type: 'gap' | 'mixed' }

function boundary(earlier: RecordDay, later: RecordDay): Boundary {
  if (earlier.type === 'missing' || later.type === 'missing') return { earlier, later, type: 'gap' }
  if (earlier.type === 'mixed' || later.type === 'mixed') return { earlier, later, type: 'mixed' }
  const a = earlier.close,
    b = later.close
  const top = ratio(b, a)
  const ppm = { top: top * million, bottom: a.top * b.bottom }
  const type = absolute(ppm.top) <= ppm.bottom ? 'near' : top > 0n ? 'rise' : 'fall'
  // Each close is adjusted / original, both in fixed-scale units.
  const implied = { top: a.top * b.bottom, bottom: b.top * unit }
  const equivalent = { top, bottom: b.top * unit }
  return { earlier, later, type, ppm, implied, equivalent }
}

export function inspectRatios(raw: LongHistory, adjusted: LongHistory) {
  const source = compareLong(raw, adjusted)
  const days = source.rows.map(inspect)
  const counts = { gap: 0, mixed: 0, rise: 0, fall: 0, near: 0 }
  const rows: Boundary[] = []
  for (let i = 1; i < days.length; i++) {
    const pair = boundary(days[i - 1], days[i])
    counts[pair.type]++
    rows.push(pair)
  }
  return { rows: rows.reverse(), counts, before: source.before }
}

export function originals(day: ValidDay) {
  return {
    raw: shown({ top: day.close.bottom, bottom: unit }, 2),
    adjusted: shown({ top: day.close.top, bottom: unit }, 9),
  }
}

export type Divisor = 'share' | 'ten'
export type CashClass = 'both' | 'amount' | 'rounded' | 'different'
export function compareCash(row: Boundary, amount: string, divisor: Divisor) {
  if (!('equivalent' in row)) return { error: '这两个日期不能核对金额。' } as const
  if (
    typeof amount !== 'string' ||
    !['share', 'ten'].includes(divisor) ||
    !/^(?:0|[1-9]\d{0,8})(?:\.\d{1,8})?$/.test(amount)
  )
    return { error: '请输入正数，整数最多九位，最多八位小数。' } as const
  const original = row.earlier.close.bottom
  const money = positive(amount) / (divisor === 'ten' ? 10n : 1n)
  if (money <= 0n || money >= original) return { error: '每股金额须大于零且小于前一日原收。' } as const
  const price = original - money
  const rounded = ((price + cent / 2n) / cent) * cent
  if (rounded === 0n) return { error: '扣减后按分取整为零，无法比较。' } as const
  const compare = (d: bigint) => {
    const deviation = {
      top: row.equivalent.top * unit - row.equivalent.bottom * d,
      bottom: row.equivalent.bottom * unit,
    }
    return { difference: deviation, close: absolute(deviation.top) * million <= deviation.bottom }
  }
  const exact = compare(money)
  const nearest = compare(original - rounded)
  const match: CashClass = exact.close
    ? nearest.close
      ? 'both'
      : 'amount'
    : nearest.close
      ? 'rounded'
      : 'different'
  return {
    match,
    exact,
    nearest,
    perShare: { top: money, bottom: unit },
    price: { top: price, bottom: unit },
    rounded: { top: rounded, bottom: unit },
  }
}

// Values have already passed the two history contracts. Keep the comparison
// in integer units, including at exactly half a fen and exactly one fen.
export function adjustedGap(other: number, proportional: number) {
  const a = positive(String(other)),
    b = positive(String(proportional))
  const delta = a - b,
    magnitude = absolute(delta)
  const band = !magnitude
    ? 'equal'
    : magnitude <= cent / 2n
      ? 'half'
      : magnitude <= cent
        ? 'one'
        : 'larger'
  return {
    band,
    rounded: ((b + cent / 2n) / cent) * cent === a,
    difference: shown({ top: delta, bottom: unit }, 9, true),
  } as const
}
