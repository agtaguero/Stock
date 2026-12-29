import { Fragment, memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent } from 'react'
import { flushSync } from 'react-dom'
import { ChevronLeft, ChevronRight, Maximize, Minus, Plus, Table2 } from 'lucide-react'
import type { MarketEvent, Period, Quote } from '@stock/contracts'
import { IconButton } from '@stock/ui'
import {
  ARCHIVE,
  CLOSE,
  OPEN,
  change,
  isIntraday,
  price,
  percent,
  scaleFor,
  seconds,
  stamp,
  timeline,
} from './axis'
import type { ChartData, Indicator } from './axis'
import { labelsFor } from './labels'
import { coordinates, paintGrid, paintSeries, palette } from './paint'
import type { Surface } from './paint'
import { groupPins, markerSize, resolveSeek, trackLabel } from './interaction'
import { CandleControls, ReferenceControl } from './CandleControls'
import { useCandles } from './useCandles'
import { candleAt, shiftCandles, zoomCandles, type CandleView } from './viewport'
import './chart.css'
import './series.css'

interface Track {
  letter: string
  label: string
  text: string
  start?: string
  action?: () => void
}
interface Props {
  data: ChartData[]
  period: Period
  at: string
  date: string
  replay: boolean
  indicators: Indicator[]
  highlight?: string
  tracks: Track[]
  onSeek: (time: string, origin?: string) => void
  onEvent: (event: MarketEvent[]) => void
  onTrackList: () => void
  onTable: () => void
  onClock: () => void
  onScale: (value: number) => void
  lastScale?: { current: number | null }
  lastSymbol?: { current: string | null }
  theme: string
  initialCandles?: 'recent' | 'all'
  viewScope?: string
  persistView?: boolean
}

function useBounds(replay: boolean) {
  const ref = useRef<HTMLDivElement>(null)
  const [size, resize] = useState<Surface>({ width: 0, height: 0, rem: 13, dpr: 1 })
  useLayoutEffect(() => {
    const target = ref.current!
    const center = target.closest('main')
    let measuredRatio = 0
    function measure() {
      const { width, height, top } = target.getBoundingClientRect()
      // Preserve the visual horizon as research tracks, comparisons and warnings
      // come and go. On short screens give priority to usable price and volume areas.
      const baseline = center
        ? Math.round(
            center.clientHeight * (replay ? 0.464 : 0.498) -
              (top - center.getBoundingClientRect().top + center.scrollTop),
          )
        : undefined
      const rem = parseFloat(getComputedStyle(target).fontSize)
      const dpr = window.devicePixelRatio || 1
      measuredRatio = dpr
      resize(last =>
        last.width === width &&
        last.height === height &&
        last.rem === rem &&
        last.dpr === dpr &&
        last.baseline === baseline
          ? last
          : { width, height, rem, dpr, baseline },
      )
    }
    // Some scale changes leave the CSS size fixed and Chromium sends no
    // resize or resolution event. Poll just the ratio on a visible chart.
    const checkScale = () => {
      if (!document.hidden && measuredRatio !== window.devicePixelRatio) measure()
    }
    const fallback = window.setInterval(checkScale, 1000)
    document.addEventListener('visibilitychange', checkScale)
    const observer = new ResizeObserver(measure)
    observer.observe(target)
    observer.observe(document.documentElement, { box: 'device-pixel-content-box' })
    window.addEventListener('resize', measure)
    measure()
    return () => {
      window.clearInterval(fallback)
      document.removeEventListener('visibilitychange', checkScale)
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [replay])
  return { ref, size }
}

export const Sparkline = memo(function Sparkline({ quote, at }: { quote: Quote; at: string }) {
  const points = quote.spark
  const progression = timeline(CLOSE).ratio(seconds(at))
  const width = Math.max(2, progression * 53)
  if (!points.length || quote.prevClose <= 0) return <span />
  const prices = points.map(value => change(value, quote.prevClose))
  const max = Math.max(2.7, ...prices.map(value => Math.abs(value)))
  const key = 'spark-' + quote.symbol
  return (
    <svg className="spark" viewBox="0 0 54 20" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={key} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="21">
          <stop offset=".5" stopColor="var(--up)" />
          <stop offset=".5" stopColor="var(--down)" />
        </linearGradient>
      </defs>
      <path stroke="var(--line)" strokeWidth=".9" d="M0 10.5h54" />
      <path
        stroke={`url(#${key})`}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.25"
        d={prices
          .map(
            (value, i) =>
              (i ? 'L' : 'M') +
              ((i * width) / Math.max(1, prices.length - 1)).toFixed(1) +
              ' ' +
              (10.5 - (value * 8.5) / max).toFixed(1),
          )
          .join(' ')}
      />
    </svg>
  )
})

function nearest(data: ChartData, x: number, xBar: ReturnType<typeof coordinates>['xBar']) {
  let lo = 0
  let hi = data.bars.length - 1
  while (lo < hi) {
    const m = Math.floor((lo + hi) / 2)
    if (xBar(data.bars[m]!, m) < x) lo = m + 1
    else hi = m
  }
  if (lo > 0 && x - xBar(data.bars[lo - 1]!, lo - 1) < xBar(data.bars[lo]!, lo) - x) return lo - 1
  return lo
}

function reducedMotion() {
  return (
    document.documentElement.dataset.motion === 'reduced' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

const full = { span: 1, offset: 0 }
export function FinancialChart(props: Props) {
  const { period, at, replay, highlight = '', indicators, tracks, onSeek, onScale } = props
  const candles = useCandles(props)
  const { active: candleMode, series: data, basis, moving } = candles
  const chart = data[0]!
  const daily = period === '1d'
  const compare = data.length > 1
  const refTitle = indicatorNote(data[0]!, period, basis)
  const { ref, size } = useBounds(replay)
  const grid = useRef<HTMLCanvasElement>(null)
  const line = useRef<HTMLCanvasElement>(null)
  const tickLabels = useRef<HTMLDivElement>(null)
  const pan = useRef<{ id: number; x: number; start: CandleView } | null>(null)
  const dragging = useRef<number | null>(null)
  const [track, setTrack] = useState<{ x: number; y: number } | null>(null)
  const [ghost, setGhost] = useState<number | null>(null)
  const [zoom, setZoom] = useState(full)
  const extent = useMemo(() => (candleMode ? 0 : scaleFor(data, period)), [data, period, candleMode])
  const localScale = useRef<number | null>(null)
  const previous = props.lastScale ?? localScale
  const symbol = chart.quote.symbol
  const lastSymbol = props.lastSymbol
  useLayoutEffect(() => {
    // Replace the previous stock in one paint. Keep the baseline and price
    // fully opaque while the incoming series settles.
    if (!lastSymbol) return
    const prior = lastSymbol.current
    lastSymbol.current = symbol
    if (!prior || prior === symbol || reducedMotion()) return
    const animation = line.current?.animate([{ opacity: 0.68 }, { opacity: 1 }], {
      id: 'stock-series-enter',
      duration: 180,
      easing: 'ease-out',
    })
    return () => animation?.cancel()
  }, [symbol, lastSymbol])
  useLayoutEffect(() => {
    const prior = previous.current
    previous.current = candleMode ? null : extent
    if (candleMode || prior === null || prior === extent) return
    onScale(extent)
    if (reducedMotion()) return
    // The new quotes need the *new* scale on the first paint. Interpolating
    // from the prior grid would clip a limit move and rebuild all paths at
    // every frame. Only ease in the confirmed grid and its labels.
    const animations = [grid.current, tickLabels.current].map(element =>
      element?.animate([{ opacity: 0.42 }, { opacity: 1 }], {
        id: 'stock-scale-enter',
        duration: 300,
        easing: 'ease-out',
      }),
    )
    return () => animations.forEach(animation => animation?.cancel())
  }, [candleMode, extent, onScale, previous])

  useLayoutEffect(() => {
    setZoom(full)
    setTrack(null)
    setGhost(null)
    dragging.current = null
    pan.current = null
  }, [period, chart.quote.symbol, props.viewScope])

  const end = replay || seconds(at) > CLOSE ? ARCHIVE : CLOSE
  const spec = useMemo(
    () => ({
      series: data,
      at,
      period,
      end,
      extent,
      highlight,
      indicators,
      basis,
      moving,
      ...(candleMode ? full : zoom),
    }),
    [data, period, at, end, extent, highlight, indicators, zoom, basis, moving, candleMode],
  )
  const projection = useMemo(() => coordinates(spec, size), [spec, size])
  const { box, xBar, xTime, timeAt, yPrice } = projection
  const labels = useMemo(() => labelsFor(spec, size, projection), [spec, size, projection])
  const chartDate = props.date
  const pins = useMemo(
    () =>
      daily && !compare ? groupPins(chart.events, at, chartDate, box.x, box.x + box.width, xTime) : [],
    [at, chart.events, daily, compare, chartDate, box, xTime],
  )
  const revision = useRef('')
  const colors = useRef<{ theme: string; value: ReturnType<typeof palette> } | null>(null)
  useLayoutEffect(() => {
    if (!grid.current || !line.current || !size.width || !size.height) return
    if (colors.current?.theme !== props.theme) {
      colors.current = { theme: props.theme, value: palette(grid.current) }
    }
    const color = colors.current.value
    const key = [
      props.theme,
      size.width,
      size.height,
      size.baseline,
      size.rem,
      size.dpr,
      spec.extent,
      period,
      box.baseline,
      compare,
      end,
      zoom.span,
      zoom.offset,
      projection.yPct(1),
      projection.marks.map(m => m.text + m.x),
      projection.ticks.map(t => t.y),
    ].join('|')
    if (key !== revision.current) {
      paintGrid(grid.current, size, projection, color)
      revision.current = key
    }
    paintSeries(line.current, spec, size, projection, color)
  }, [spec, projection, size, props.theme, period, end, zoom, compare, box])
  const adjustZoom = useCallback(
    (factor: number) => {
      setZoom(prev => {
        const span = Math.max(0.125, Math.min(1, factor * prev.span))
        const current = daily ? timeline(end).ratio(seconds(at)) : 1
        const offset = Math.max(0, Math.min(1 - span, 1 - current - span * 0.22))
        return { span, offset }
      })
    },
    [daily, end, at],
  )

  const wheelState = useRef({ pixels: 0, stamp: 0 })
  const { view: candleView, total: candleTotal, save: saveView } = candles
  useLayoutEffect(() => {
    const root = ref.current!
    const handle = (e: WheelEvent) => {
      if (!e.deltaY || (!candleMode && !e.ctrlKey && !e.metaKey)) return
      if (candleMode && (e.shiftKey || pan.current)) return
      const x = e.clientX - root.getBoundingClientRect().left
      if (candleMode && (x < box.x || x > box.x + box.width)) return
      e.preventDefault()
      if (!candleMode) {
        adjustZoom(e.deltaY < 0 ? 0.8 : 1.25)
        return
      }
      const wheel = wheelState.current
      if (e.timeStamp - wheel.stamp > 160 || wheel.pixels * e.deltaY < 0) wheel.pixels = 0
      wheel.stamp = e.timeStamp
      wheel.pixels += e.deltaY * (e.deltaMode === 1 ? 20 : e.deltaMode === 2 ? 100 : 1)
      if (Math.abs(wheel.pixels) < 36) return
      const factor = wheel.pixels < 0 ? 0.8 : 1.25
      wheel.pixels = 0
      const next = zoomCandles(candleView, candleTotal, factor, (x - box.x) / box.width)
      if (next.count !== candleView.count) saveView(next)
    }
    root.addEventListener('wheel', handle, { passive: false })
    return () => root.removeEventListener('wheel', handle)
  }, [ref, adjustZoom, box, candleMode, candleView, candleTotal, saveView])

  function position(e: PointerEvent) {
    const b = ref.current!.getBoundingClientRect()
    return { x: e.clientX - b.left, y: e.clientY - b.top }
  }
  function cursorAt(x: number) {
    return resolveSeek(pins, x, xTime, timeAt)
  }
  function move(e: PointerEvent) {
    const point = position(e)
    if (pan.current?.id === e.pointerId) {
      const { x, start } = pan.current
      const next = shiftCandles(start, candleTotal, ((x - point.x) * start.count) / box.width)
      if (next.first !== candleView.first) saveView(next, undefined, false)
      return
    }
    if (dragging.current === e.pointerId) {
      // Pointer moves arrive just before a paint. Keep the lightweight clock
      // and thumb in that frame. The data query still waits for pointerup.
      const next = cursorAt(point.x)
      if (next !== ghost) flushSync(() => setGhost(next))
    } else setTrack(point)
  }
  function start(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || (e.target as Element).closest('button,[role="slider"]:not(.moon-grab)')) return
    if (candleMode) {
      const { x, y } = position(e)
      if (x < box.x || x > box.x + box.width || y < box.top || y > box.volumeBottom) return
      pan.current = { id: e.pointerId, x, start: candleView }
      setTrack(null)
      e.currentTarget.setPointerCapture(e.pointerId)
      return
    }
    if (!daily) return
    e.currentTarget.setPointerCapture(e.pointerId)
    dragging.current = e.pointerId
    setTrack(null)
    setGhost(cursorAt(position(e).x))
    e.currentTarget.querySelector<HTMLElement>('[role=slider]')?.focus({ preventScroll: true })
  }
  function finish(e: PointerEvent) {
    if (pan.current?.id === e.pointerId) {
      const { x, start } = pan.current
      pan.current = null
      const end = position(e).x
      if (Math.abs(x - end) < 3) {
        const bar = chart.bars[candleAt(candleView.count, (end - box.x) / box.width)]
        if (bar) candles.choose(bar)
      } else saveView(shiftCandles(start, candleTotal, ((x - end) * start.count) / box.width))
      return
    }
    if (dragging.current !== e.pointerId) return
    dragging.current = null
    setGhost(null)
    onSeek(stamp(cursorAt(position(e).x)), '时间轴')
  }
  const last = chart.bars.at(-1)
  const activeAt = ghost ?? seconds(at)
  const moon = xTime(activeAt)
  const visibleMoon = daily && moon >= box.x - 1 && moon <= box.x + box.width + 1
  const plotMinute = daily && seconds(at) <= CLOSE
  const provisional = daily && !compare && replay && last && !last.complete
  const point =
    track &&
    (candleMode
      ? candleAt(candleView.count, (track.x - box.x) / box.width)
      : nearest(chart, track.x, xBar))
  const hovered = point !== null ? chart.bars[point] : undefined
  const readX = hovered && point !== null ? xBar(hovered, point) : 0
  const inspect =
    hovered &&
    track &&
    track.x >= box.x &&
    track.x <= box.x + box.width &&
    track.y > 32 &&
    track.y < box.volumeBottom &&
    Math.abs(readX - track.x) <= Math.max(7, box.width / Math.max(1, chart.bars.length * zoom.span))
  const style = {
    '--chart-x': box.x + 'px',
    '--rule-height': 1 / size.dpr + 'px',
    '--water-y': box.baseline + 'px',
    '--moon-x': (visibleMoon ? moon : -10) + 'px',
    '--volume-height': box.volumeBottom + 'px',
  } as CSSProperties

  return (
    <figure
      className="financial-chart"
      data-period={period}
      data-count={chart.bars.length}
      data-comparison={compare}
      style={style}
      aria-label={
        chart.quote.name +
        ' ' +
        refTitle +
        (candleMode ? '，' + chart.bars.length + ' 根' : '，尺度 ±' + extent + '%') +
        '，截至 ' +
        props.date +
        ' ' +
        at
      }
    >
      <div
        className={'chart-body' + (candleMode ? ' candles' : '')}
        ref={ref}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={finish}
        onPointerCancel={() => {
          if (pan.current) saveView(pan.current.start)
          pan.current = null
          dragging.current = null
          setGhost(null)
        }}
        onPointerLeave={() => setTrack(null)}
      >
        <canvas ref={grid} aria-hidden="true" />
        <canvas ref={line} aria-hidden="true" />
        {visibleMoon && (
          <div className="moon-line" aria-hidden="true">
            <i className="ripples" />
          </div>
        )}
        {pins.map(({ x, events }, i) => {
          const first = events[0]!
          const { width, compact, adjacent } = markerSize(
            { x, events },
            pins[i + 1],
            visibleMoon ? moon : null,
            box.x + box.width,
            size.rem,
          )
          const volume = first.kind === 'alert' && first.title.startsWith('一分钟成交')
          const label = volume
            ? '10:32 放量'
            : first.time.slice(11, 16) +
              ' ' +
              {
                order: '委托',
                research: '研究',
                announcement: first.catalogue ? '目录' : '公告',
                alert: '提醒',
              }[first.kind]
          const index = nearest(chart, x, xBar)
          const bar = chart.bars[index]
          const bottom = bar ? yPrice(bar.close, chart.quote.prevClose) : box.baseline
          const title = events
            .map(e => e.time.slice(-8) + (e.catalogue ? ' 目录可用 · ' : ' ') + e.title)
            .join('\n')
          return (
            <button
              key={first.eventId}
              className={'event-pin' + (compact ? ' pin-compact' : '') + (adjacent ? ' adjacent' : '')}
              style={{ left: x, width }}
              aria-label={events.length > 1 ? '并入 ' + events.length + ' 条，' + title : title}
              title={title}
              onClick={() => props.onEvent(events)}
            >
              {!compact && (
                <>
                  <i style={{ height: Math.max(14, bottom - 1.65 * size.rem - 9) }} />
                  {label}
                </>
              )}
              {events.length > 1 ? (
                <span className="pin-count">{events.length}</span>
              ) : (
                compact && <span className="pin-dot" />
              )}
            </button>
          )
        })}
        {visibleMoon && (
          <div
            className={'moon-grab' + (ghost !== null ? ' dragging' : '')}
            tabIndex={0}
            role="slider"
            aria-label="月亮时间轴"
            aria-orientation="horizontal"
            aria-valuemin={OPEN}
            aria-valuemax={end}
            aria-valuenow={activeAt}
            aria-valuetext={props.date + ' ' + stamp(activeAt)}
            onKeyDown={e => {
              if (e.key === 'Home' || e.key === 'End') {
                e.preventDefault()
                e.stopPropagation()
                onSeek(stamp(e.key === 'Home' ? OPEN : end), '时间轴')
              }
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                e.stopPropagation()
                props.onClock()
              }
            }}
          >
            <i className="moon-ball" />
            <b className={moon > size.width - 102 ? 'to-left' : ''}>
              {ghost !== null || replay ? stamp(activeAt) : at.slice(0, 5)}
            </b>
          </div>
        )}
        {provisional && <span className="incomplete-note">{last.time.slice(11, 16)} 未收齐</span>}
        {candleMode ? (
          <ReferenceControl candles={candles} label={periodLabel(period)} />
        ) : (
          !daily && <div className="reference-caption">{refTitle}</div>
        )}
        {basis && basis.complete && (
          <span
            className="candle-basis"
            aria-hidden="true"
            style={{ top: box.baseline, left: xBar(basis, chart.bars.indexOf(basis)) }}
          />
        )}
        <span className="chart-reference" aria-hidden="true" style={{ top: labels.base.y }}>
          {labels.base.text}
        </span>
        <div ref={tickLabels}>
          {labels.ticks.map(tick => (
            <span
              className="chart-tick"
              aria-hidden="true"
              key={tick.text}
              style={{ top: tick.y, right: box.x }}
            >
              {tick.text}
            </span>
          ))}
        </div>
        {labels.ends.map(({ x, y, pct, text, symbol, name, i, top }) => (
          <div
            className={`chart-end endpoint-${i} ${pct > 0 ? 'up' : pct < 0 ? 'down' : ''}`}
            aria-hidden="true"
            key={symbol}
            style={{ left: x, top: y, opacity: highlight && highlight !== symbol ? 0.3 : 1 }}
          >
            <i className={provisional ? 'provisional' : undefined} />
            {compare && (
              <span
                className="endpoint-rule"
                style={{
                  width: Math.hypot(top - y, 10),
                  transform: 'rotate(' + Math.atan2(top - y, 10) + 'rad)',
                }}
              />
            )}
            <b style={{ top: top - y }}>
              {compare && <span>{name}</span>}
              {text}
            </b>
          </div>
        ))}
        {labels.mean && plotMinute && visibleMoon && (
          <span className="average-label" style={{ left: labels.mean.left, top: labels.mean.y }}>
            {labels.mean.text}
          </span>
        )}
        {inspect && hovered && track && (
          <>
            <div className="crosshair" style={{ left: readX }} />
            <div
              className={'hover-box' + (compare ? ' compare-readout' : '')}
              style={{
                left: readX > size.width * 0.58 ? box.x : undefined,
                right: readX <= size.width * 0.58 ? box.x : undefined,
              }}
            >
              {compare ? (
                <>
                  <b>
                    {hovered.time.slice(11, 16)} 起 · {hovered.complete ? '已收齐' : '未收齐'}
                  </b>
                  {data.map(other => {
                    const { quote, bars } = other
                    const value = bars.find(b => b.time === hovered.time)
                    const pct =
                      value && quote.prevClose > 0 ? change(value.close, quote.prevClose) : null
                    return (
                      <Fragment key={quote.symbol}>
                        <span data-active={highlight === quote.symbol}>{quote.name}</span>
                        <span
                          className={
                            pct !== null && pct > 0 ? 'up' : pct !== null && pct < 0 ? 'down' : ''
                          }
                          data-active={highlight === quote.symbol}
                        >
                          {pct === null ? '—' : percent(pct)}
                        </span>
                      </Fragment>
                    )
                  })}
                </>
              ) : (
                <>
                  <b>{isIntraday(period) ? hovered.time.slice(5, 16) : hovered.time.slice(0, 10)}</b>
                  <span>{hovered.complete ? '已收齐' : '未收齐'}</span>
                  <span>开 {price(hovered.open)}</span>
                  <span>高 {price(hovered.high)}</span>
                  <span>收 {price(hovered.close)}</span>
                  <span>低 {price(hovered.low)}</span>
                  <span className="full-width">{(hovered.volume / 100).toLocaleString('zh-CN')} 手</span>
                  {moving &&
                    point !== null &&
                    Object.entries(moving).map(([n, values]) => {
                      const value = values[point]
                      return (
                        <span className="full-width" key={n}>
                          MA {n}　{value == null ? '—' : price(value)}
                        </span>
                      )
                    })}
                </>
              )}
            </div>
          </>
        )}
        {!candleMode && (
          <div className={'chart-tools' + (zoom.span < 1 ? ' zoomed' : '')}>
            {zoom.span < 1 && (
              <>
                <IconButton
                  label="向前平移"
                  disabled={zoom.offset + zoom.span >= 1}
                  onClick={() =>
                    setZoom({ ...zoom, offset: Math.min(1 - zoom.span, zoom.offset + zoom.span / 3) })
                  }
                >
                  <ChevronLeft size={14} />
                </IconButton>
                <IconButton
                  label="向后平移"
                  disabled={zoom.offset === 0}
                  onClick={() => setZoom({ ...zoom, offset: Math.max(0, zoom.offset - zoom.span / 3) })}
                >
                  <ChevronRight size={14} />
                </IconButton>
              </>
            )}
            <IconButton label="缩小图表" disabled={zoom.span === 1} onClick={() => adjustZoom(2)}>
              <Minus size={14} />
            </IconButton>
            <IconButton label="放大图表" disabled={zoom.span <= 0.125} onClick={() => adjustZoom(0.5)}>
              <Plus size={14} />
            </IconButton>
            {zoom.span < 1 && (
              <IconButton label="还原图表" onClick={() => setZoom(full)}>
                <Maximize size={14} />
              </IconButton>
            )}
            <IconButton label="查看图表数据表" onClick={props.onTable}>
              <Table2 size={14} />
            </IconButton>
          </div>
        )}
      </div>
      {candleMode && <CandleControls candles={candles} onTable={props.onTable} />}
      {daily && tracks.length > 0 && !compare && (
        <div className="tracks">
          {tracks.map(track => {
            const start = track.start && xTime(seconds(track.start))
            const showBar =
              typeof start === 'number' && start >= box.x && start <= Math.min(moon, box.x + box.width)
            const labelLeft = trackLabel(
              size.width,
              size.rem,
              box.x,
              showBar ? start : null,
              moon,
              track.text,
            )
            return (
              <button className="track" key={track.letter} onClick={track.action || props.onTrackList}>
                <strong>{track.letter}</strong>
                <span>{track.label}</span>
                {showBar && (
                  <i
                    className="track-bar"
                    style={{
                      left: start,
                      width: Math.max(8, Math.min(moon, box.x + box.width) - start - 6),
                    }}
                  />
                )}
                <span className="track-text truncate" style={{ left: labelLeft }} title={track.text}>
                  {track.text}
                </span>
              </button>
            )
          })}
          <button className="compact-tracks" onClick={props.onTrackList}>
            <strong>演示轨道</strong>
            <span className="truncate">{tracks.find(t => t.start)?.text || tracks[0]?.text}</span>
            <ChevronRight size={14} />
          </button>
        </div>
      )}
    </figure>
  )
}

function periodLabel(period: Period) {
  return { '1d': '分时', '5d': '五日', day: '日 K', week: '周 K', month: '月 K' }[period]
}

function indicatorNote(item: ChartData, period: Period, basis?: ChartData['bars'][number]) {
  if (period === '1d') return '分时 · 昨收 ' + price(item.quote.prevClose)
  const first = basis ?? item.bars[0]
  return (
    periodLabel(period) +
    ' · 不复权' +
    (first
      ? ' · 参考 ' + first.time.slice(0, 10) + ' ' + price(first.complete ? first.close : first.open)
      : '') +
    (item.bars.at(-1)?.complete === false ? ' · 末段未收齐' : '')
  )
}
