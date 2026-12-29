import { useCallback, useMemo, useState } from 'react'
import type { Bar, Period } from '@stock/contracts'
import { isIntraday } from './axis'
import type { ChartData, Indicator } from './axis'
import { candleView, defaultCount, parseView, visibleAverage } from './viewport'
import type { CandleView, SavedView } from './viewport'

type Options = {
  period: Period
  indicators: Indicator[]
  data: ChartData[]
  initialCandles?: 'recent' | 'all'
  viewScope?: string
  persistView?: boolean
}

function storage(persistent: boolean) {
  return persistent ? window.localStorage : window.sessionStorage
}

function read(key: string, persistent: boolean) {
  try {
    return parseView(storage(persistent).getItem(key))
  } catch {
    return undefined
  }
}

export function useCandles({
  period,
  indicators,
  data,
  viewScope,
  initialCandles,
  persistView = false,
}: Options) {
  const active = !isIntraday(period)
  const { quote, bars } = data[0]!
  // Persistent layout is opt-in for the primary demo. A linked window or a
  // past observation has its own view and cannot move the primary window.
  const key = active ? JSON.stringify(['stock.candles.1', viewScope, period, quote.symbol]) : ''
  const [state, setState] = useState<{ key: string; saved: SavedView }>()
  const saved = useMemo(() => {
    if (active && viewScope) return state?.key === key ? state.saved : read(key, persistView)
    if (active && state?.key === key) return state.saved
  }, [active, key, persistView, state, viewScope])

  const initialCount = initialCandles === 'all' ? bars.length : defaultCount(period, bars.length)
  const view = useMemo(
    () => (active ? candleView(bars, period, saved, initialCount) : { first: 0, count: bars.length }),
    [active, bars, period, saved, initialCount],
  )
  const series = useMemo(() => {
    if (!active || view.count === bars.length) return data
    return [{ ...data[0]!, bars: bars.slice(view.first, view.first + view.count) }]
  }, [active, data, bars, view])
  const basis = useMemo(() => {
    if (!active) return undefined
    const slice = series[0]!.bars
    return slice.find(b => b.complete && b.time === saved?.reference) ?? slice[0]
  }, [active, series, saved])
  const moving = useMemo(() => {
    if (!active) return undefined
    const lines: Record<number, (number | null)[]> = {}
    for (const n of [5, 10, 20] as const) {
      if (indicators.includes(`ma${n}`)) lines[n] = visibleAverage(bars, view, n)
    }
    return lines
  }, [active, bars, indicators, view])
  const save = useCallback(
    (next: CandleView, reference = saved?.reference ?? null, persist = true) => {
      const end = next.first + next.count
      const selected: SavedView = {
        count: next.count,
        through: end >= bars.length ? null : bars[end - 1]!.time,
        reference,
      }
      setState({ key, saved: selected })
      if (!viewScope || !persist) return
      try {
        storage(persistView).setItem(key, JSON.stringify(selected))
      } catch {
        // Browsing still works with a full or inaccessible profile.
      }
    },
    [bars, key, persistView, saved, viewScope],
  )
  const choose = (bar: Bar) => {
    if (bar.complete) save(view, bar.time === saved?.reference ? null : bar.time)
  }
  return { active, view, series, basis, moving, save, choose, initialCount, total: bars.length }
}
