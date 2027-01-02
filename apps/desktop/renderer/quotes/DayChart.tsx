import { memo, useMemo, useRef, useState } from 'react'
import type { OnlineBar } from '@stock/contracts'
import { chartGaps } from './chartGaps'
import './quotes.css'

// Reuse the two formatters across cells, cursor movement and chart switches.
const prices = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 4 })
const numbers = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 4 })
export const money = (n: number) => prices.format(n)
export const count = (n: number | null) => (n === null ? '—' : numbers.format(n))
export const rate = (n: number | null) => (n === null ? '—' : count(n) + '%')

const grid = (
  <>
    {[0, 42.5, 85, 127.5, 170, 230].map(level => (
      <line
        key={level}
        x1={0}
        x2={800}
        y1={level}
        y2={level}
        stroke="var(--axis)"
        vectorEffect="non-scaling-stroke"
      />
    ))}
  </>
)

// The scale, candles and axis labels change with the quote response, never
// with the cursor. Keep this layer inside its chart, not in a shared cache.
function drawSeries(bars: OnlineBar[]) {
  const max = Math.max(...bars.map(b => b.high))
  const min = Math.min(...bars.map(b => b.low))
  const maxLots = Math.max(1, ...bars.map(b => b.lots ?? 0))
  const pad = Math.max(0.02, (max - min) / 10)
  const upper = max + pad
  const lower = Math.max(0, min - pad)
  const y = (price: number) => (170 * (upper - price)) / (upper - lower)
  const step = 800 / bars.length
  const w = Math.min(22, step * 0.62)
  const x = (i: number) => 800 - (i + 0.5) * step
  const review = chartGaps(bars)
  const dividers = review.gaps.map(({ index, newer, missing }) => {
    const position = x(index) - step / 2
    return (
      <line
        key={newer}
        className="online-gap"
        data-kind={missing ? 'missing' : 'unknown'}
        x1={position}
        x2={position}
        y1={0}
        y2={230}
        strokeDasharray={missing ? '5 4' : '1 4'}
        vectorEffect="non-scaling-stroke"
      />
    )
  })
  const candles = (
    <>
      {bars.map((item, i) => {
        const color =
          item.open === item.last
            ? 'var(--secondary)'
            : item.open < item.last
              ? 'var(--up)'
              : 'var(--down)'
        const top = y(Math.max(item.open, item.last))
        const height = Math.abs(y(item.open) - y(item.last))
        const vol = item.lots === null ? 0 : (item.lots / maxLots) * 48
        return (
          <g key={item.date} stroke={color}>
            <line
              x1={x(i)}
              x2={x(i)}
              y1={y(item.high)}
              y2={y(item.low)}
              vectorEffect="non-scaling-stroke"
            />
            <rect
              x={x(i) - w / 2}
              y={top}
              width={w}
              height={Math.max(1, height)}
              fill={item.open < item.last && height > 1 ? 'var(--raised)' : color}
              strokeWidth="1.25"
              vectorEffect="non-scaling-stroke"
            />
            {vol > 0 && (
              <rect
                x={x(i) - w / 2}
                y={230 - vol}
                width={w}
                height={vol}
                stroke="none"
                fill={color}
                opacity={0.62}
              />
            )}
          </g>
        )
      })}
    </>
  )
  const axis = (
    <div className="online-axis" aria-hidden="true">
      {[0, 1, 2, 3, 4].map(tick => (
        <span key={tick} style={{ top: ((tick * 42.5) / 230) * 100 + '%' }}>
          {money(upper - (tick * (upper - lower)) / 4)}
        </span>
      ))}
      <span style={{ top: '91%' }}>量 / 手</span>
    </div>
  )
  const dates = (
    <div className="online-dates">
      {bars.length > 1 && <span>{bars.at(-1)!.date}</span>}
      {bars.length > 4 && <span>{bars[Math.floor(bars.length / 2)].date}</span>}
      <span>{bars[0].date}</span>
    </div>
  )
  return { x, y, step, candles, axis, dates, review, dividers }
}

export const DayChart = memo(function DayChart({ bars }: { bars: OnlineBar[] }) {
  const plot = useRef<HTMLDivElement>(null)
  const { x, y, step, candles, axis, dates, review, dividers } = useMemo(() => drawSeries(bars), [bars])
  const [selected, setIndex] = useState(0)
  const intervals = useMemo(
    () =>
      review.gaps.length > 0 && (
        <details className="online-gaps">
          <summary>
            日线间隔 ·{' '}
            {[
              review.absent ? '缺 ' + review.absent + ' 个计划开市日记录' : '',
              review.unknown ? '日历待核 ' + review.unknown + ' 处' : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </summary>
          <p>
            横轴按返回记录等距排列。虚线标记中间缺报，点线表示日历待核。选择一处定位右端，按左键看前一条。缺报原因待核。
          </p>
          {review.gaps.map(({ index: i, older, newer, missing }) => (
            <div key={newer} className="online-interval">
              <button
                type="button"
                onClick={() => {
                  setIndex(i)
                  plot.current?.focus({ preventScroll: true })
                  plot.current?.scrollIntoView({ block: 'center' })
                }}
              >
                定位 {older} 至 {newer}
              </button>
              {missing === null ? (
                <span>日历待核，无法判断缺报天数。</span>
              ) : missing.length <= 3 ? (
                <span>未返回 {missing.join('、')}</span>
              ) : (
                <details>
                  <summary>查看缺少的 {missing.length} 日</summary>
                  <span>{missing.join('、')}</span>
                </details>
              )}
            </div>
          ))}
        </details>
      ),
    [review],
  )
  const index = selected < bars.length ? selected : 0
  const bar = bars[index]
  const open = money(bar.open)
  const high = money(bar.high)
  const low = money(bar.low)
  const last = money(bar.last)
  const lots = count(bar.lots)

  return (
    <figure className="online-figure">
      <figcaption>
        <strong>{bar.date}</strong>
        <span>开 {open}</span>
        <span>高 {high}</span>
        <span>低 {low}</span>
        <span>
          {index === 0 ? '最新' : '收'} {last}
        </span>
        <span>量 {lots} 手</span>
      </figcaption>
      <div
        className="online-plot"
        ref={plot}
        tabIndex={0}
        role="slider"
        aria-label="按左右键查看各交易日"
        aria-valuemin={1}
        aria-valuemax={bars.length}
        aria-valuenow={bars.length - index}
        aria-valuetext={
          bar.date +
          '，开 ' +
          open +
          '，高 ' +
          high +
          '，低 ' +
          low +
          '，最新 ' +
          last +
          '，成交量 ' +
          lots +
          ' 手' +
          (review.notes.get(index) ?? '')
        }
        onKeyDown={event => {
          const next = {
            ArrowLeft: index + 1,
            ArrowRight: index - 1,
            ArrowDown: index + 1,
            ArrowUp: index - 1,
            Home: bars.length - 1,
            End: 0,
          }[event.key]
          if (next === undefined) return
          event.preventDefault()
          setIndex(Math.min(bars.length - 1, Math.max(0, next)))
        }}
        onPointerMove={event => {
          const rect = event.currentTarget.getBoundingClientRect()
          if (!(rect.width > 0)) return
          const i = Math.floor(((rect.right - event.clientX) / rect.width) * bars.length)
          setIndex(Math.min(bars.length - 1, Math.max(0, i)))
        }}
        onPointerLeave={() => setIndex(0)}
      >
        <svg preserveAspectRatio="none" viewBox="0 0 800 230" aria-hidden="true">
          {grid}
          <rect x={x(index) - step / 2} y={0} width={step} height={230} fill="var(--lighter)" />
          <path
            d={'M ' + x(index) + ' 0 v 230 M 0 ' + y(bar.last) + ' H 800'}
            stroke="var(--vwap)"
            strokeDasharray="4 4"
            fill="none"
            vectorEffect="non-scaling-stroke"
          />
          {candles}
          {dividers}
        </svg>
        {axis}
      </div>
      {dates}
      {intervals}
    </figure>
  )
})

export const DayTable = memo(function DayTable({ bars }: { bars: OnlineBar[] }) {
  return (
    <div className="online-table" tabIndex={0}>
      <table aria-label="每日价量明细">
        <thead>
          <tr>
            {[
              '行情日',
              '开盘',
              '最高',
              '最低',
              '最新 / 收',
              '成交量（手）',
              '成交额（元）',
              '换手率',
            ].map(label => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {bars.map(b => (
            <tr key={b.date}>
              <th scope="row">{b.date}</th>
              <td>{money(b.open)}</td>
              <td>{money(b.high)}</td>
              <td>{money(b.low)}</td>
              <td>{money(b.last)}</td>
              <td>{count(b.lots)}</td>
              <td>{count(b.amount)}</td>
              <td>{rate(b.turnover)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
})
