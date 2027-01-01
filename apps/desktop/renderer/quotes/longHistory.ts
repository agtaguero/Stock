import { aShareSymbol, longSession, shanghaiStamp, type LongHistory } from '@stock/contracts'

type Bar = LongHistory['bars'][number]
const day = 86400000
const keys = ['open', 'high', 'low', 'last'] as const
export type PriceKey = (typeof keys)[number]

export function forward(q: LongHistory) {
  return q.basis === 'ratio-forward-per-request'
}
export function displayPrice(q: LongHistory, value: number) {
  return forward(q) ? '≈' + value.toFixed(6) : value.toFixed(2)
}

// Both daily series are sourced from the same service. Keep their request
// times and basis separate, and reject mismatched pairs instead of joining.
export function longCutoff(q: LongHistory, other?: LongHistory) {
  if (other && (other.symbol !== q.symbol || q.basis === other.basis))
    throw Error('不能配对不同代码或相同价格口径。')
  for (const s of other ? [q, other] : [q]) {
    if (
      s.kind !== 'long' ||
      s.source !== 'tickflow-free/klines' ||
      s.scope !== 'personal-display' ||
      (s.basis !== 'unadjusted-per-request' && !forward(s)) ||
      typeof s.basisEcho !== 'boolean' ||
      typeof s.symbol !== 'string' ||
      aShareSymbol(s.symbol) !== s.symbol ||
      ![s.requestedAt, s.receivedAt, s.checkedAt].every(Number.isSafeInteger) ||
      s.requestedAt < 0 ||
      s.requestedAt > s.receivedAt ||
      s.receivedAt > s.checkedAt ||
      s.checkedAt >= Date.UTC(10000, 0, 1) - 28800000 ||
      !Array.isArray(s.bars) ||
      s.bars.length < 1 ||
      s.bars.length > 1000
    )
      throw Error('无法核对长日线口径。')
    const today = shanghaiStamp(s.receivedAt).slice(0, 10)
    for (const [i, b] of s.bars.entries()) {
      if (
        !b ||
        typeof b.date !== 'string' ||
        b.date > today ||
        longSession(b.date) === false ||
        (i > 0 && b.date >= s.bars[i - 1].date) ||
        !keys.every(
          k =>
            Number.isFinite(b[k]) &&
            b[k] >= 1e-6 &&
            b[k] < 1e9 &&
            (forward(s) || Math.round(b[k] * 100) / 100 === b[k]),
        ) ||
        b.low > Math.min(b.open, b.last) ||
        b.high < Math.max(b.open, b.last)
      )
        throw Error('长日线日期或价格异常。')
    }
  }
  return shanghaiStamp(Math.min(q.requestedAt, other?.requestedAt ?? q.requestedAt)).slice(0, 10)
}

export type PairDay = { date: string; raw?: Bar; adjusted?: Bar }
export function compareLong(raw: LongHistory, adjusted: LongHistory) {
  const before = longCutoff(raw, adjusted)
  if (forward(raw) || !forward(adjusted)) throw Error('须分开核对两种价格。')
  let ignored = 0,
    outside = 0
  const dates = new Map<string, PairDay>()
  for (const [side, series] of [
    ['raw', raw],
    ['adjusted', adjusted],
  ] as const) {
    for (const bar of series.bars) {
      if (bar.date >= before) {
        ignored++
        continue
      }
      if (longSession(bar.date) !== true) {
        outside++
        continue
      }
      const d: PairDay = dates.get(bar.date) ?? { date: bar.date }
      d[side] = bar
      dates.set(bar.date, d)
    }
  }
  const known = [...dates.keys()].sort()
  const rows: PairDay[] = []
  let matched = 0,
    rawOnly = 0,
    adjustedOnly = 0,
    neither = 0
  if (known.length) {
    const stop = Date.parse(known.at(-1)!)
    for (let t = Date.parse(known[0]); t <= stop; t += day) {
      const date = new Date(t).toISOString().slice(0, 10)
      if (longSession(date) !== true) continue
      const d: PairDay = dates.get(date) ?? { date }
      if (d.raw && d.adjusted) matched++
      else if (d.raw) rawOnly++
      else if (d.adjusted) adjustedOnly++
      else neither++
      rows.push(d)
    }
  }
  return { before, ignored, outside, matched, rawOnly, adjustedOnly, neither, rows }
}
