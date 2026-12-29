import { useEffect, useRef, useState } from 'react'
import { candleAt, minimumCandles, shiftCandles, zoomCandles, type CandleView } from '@stock/charts'
import { Compare } from './Compare'
import type { DailyPoint, LocalEdition } from '@stock/contracts'
import { changes, move, whole, yuan } from './values'

const priceLabels = ['开盘', '最高', '最低', '前收', '成交股数', '成交额（元）']
export function DailyChart({
  points,
  current,
  editions,
}: {
  points: DailyPoint[]
  current: LocalEdition
  editions: LocalEdition[]
}) {
  const total = points.length
  const [view, setView] = useState(() => ({
    first: Math.max(0, total - 80),
    count: Math.min(total, 80),
    index: total - 1,
  }))
  const [expanded, expand] = useState(false)
  const slider = useRef<HTMLInputElement>(null)
  const drag = useRef<{
    id: number
    x: number
    width: number
    start: CandleView
    anchor: number
  } | null>(null)
  const { first: start, count, index } = view
  const rows = points.slice(start, start + count)
  const row = points[index]

  useEffect(() => {
    const input = slider.current
    if (!input || total <= minimumCandles) return
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || drag.current || !event.deltaY) return
      event.preventDefault()
      const box = input.getBoundingClientRect()
      const anchor = (event.clientX - box.x) / box.width
      setView(current => {
        const next = zoomCandles(current, total, event.deltaY < 0 ? 0.8 : 1.25, anchor)
        if (next.count === current.count) return current
        return { ...next, index: current.first + candleAt(current.count, anchor) }
      })
    }
    input.addEventListener('wheel', wheel, { passive: false })
    return () => input.removeEventListener('wheel', wheel)
  }, [total])
  if (!row || !rows.length) return null
  const high = Math.max(...rows.map(v => v.highFen))
  const low = Math.min(...rows.map(v => v.lowFen))
  const maxVolume = Math.max(1, ...rows.map(v => v.volumeShares))
  const width = 810
  const step = width / rows.length
  const dx = Math.min(16, Math.max(1.2, step * 0.66))
  const x = (i: number) => (i + 0.5) * step
  const y = (num: number) => (high === low ? 95 : 12 + (164 * (high - num)) / (high - low))
  const prices = Array.from(
    new Set([high, ...[1, 2, 3].map(n => low + Math.round(((high - low) / 4) * n)), low]),
  )
  const dates = Array.from(
    new Set([0, ...[1, 2, 3].map(n => Math.round(((count - 1) / 4) * n)), count - 1]),
  ).sort((a, b) => a - b)
  const values = [
    yuan(row.openFen),
    yuan(row.highFen),
    yuan(row.lowFen),
    yuan(row.preCloseFen),
    whole(row.volumeShares),
    yuan(row.amountFen),
  ]
  const difference = changes(row)
  const tone =
    !row.preCloseFen || row.closeFen === row.preCloseFen
      ? ''
      : row.closeFen > row.preCloseFen
        ? 'up'
        : 'down'
  function update(next: number) {
    const selected = Math.max(0, Math.min(next, total - 1))
    // Picking a candle must not shift the date beneath a stationary pointer.
    const first = Math.min(selected, Math.max(start, selected - count + 1))
    setView({ first, count, index: selected })
  }
  function resize(count: number) {
    const first = Math.max(0, Math.min(total - count, index - Math.floor(count / 2)))
    setView({ first, count, index })
  }
  const correction = points.findIndex((p, i) => p.previous && i > index)
  const nextChange = correction >= 0 ? correction : points.findIndex(p => p.previous)
  return (
    <div className={'day-chart' + (expanded ? ' expanded' : '')}>
      <div className="daily-title">
        <div>
          <b>{row.name || row.symbol}</b> {row.name && row.symbol} <span>· {row.date} 收盘</span>
        </div>
        <span className="spacer" />
        <strong className={tone}>
          {yuan(row.closeFen)} <small>{move(row.closeFen, row.preCloseFen)}</small>
        </strong>
        <button
          type="button"
          className="link day-expand"
          aria-pressed={expanded}
          onClick={() => expand(!expanded)}
        >
          {expanded ? '收起图表' : '展开图表'}
        </button>
      </div>
      <dl className="day-fields">
        {priceLabels.map((label, i) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{values[i]}</dd>
          </div>
        ))}
      </dl>
      {difference.length > 0 && (
        <div className="day-revised" role="status">
          本版更正　{difference.join('　')}
        </div>
      )}
      <div className="local-plot">
        <div className="local-price">
          <div className="price-axis" aria-hidden="true">
            <span className="axis-space">{yuan(Math.max(...points.map(p => p.highFen)))}</span>
            <span className="axis-space">成交量</span>
            {prices.map(price => (
              <span key={price} style={{ top: (100 * y(price)) / 242 + '%' }}>
                {yuan(price)}
              </span>
            ))}
            <span style={{ top: '89%' }}>成交量</span>
          </div>
          <svg viewBox="0 0 810 242" preserveAspectRatio="none" aria-hidden="true">
            {[...prices.map(y), 192, 240].map(n => (
              <line
                key={n}
                x1={0}
                x2={810}
                y1={n}
                y2={n}
                stroke="var(--axis)"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            <rect
              x={x(index - start) - Math.min(17, step / 2)}
              width={Math.min(34, step)}
              height={241}
              fill="var(--tint)"
            />
            {rows.map((v, i) => {
              const color =
                v.closeFen === v.openFen
                  ? 'var(--secondary)'
                  : v.closeFen > v.openFen
                    ? 'var(--up)'
                    : 'var(--down)'
              const top = Math.min(y(v.closeFen), y(v.openFen))
              const volumeHeight = Math.max(1, (v.volumeShares / maxVolume) * 42)
              return (
                <g key={v.date} stroke={color} fill={color}>
                  <path
                    d={`M${x(i)},${y(v.highFen)} V${y(v.lowFen)}`}
                    vectorEffect="non-scaling-stroke"
                  />
                  <rect
                    x={x(i) - dx / 2}
                    y={top}
                    width={dx}
                    height={Math.max(1, Math.abs(y(v.openFen) - y(v.closeFen)))}
                    fill={v.closeFen > v.openFen ? 'var(--paper)' : color}
                    vectorEffect="non-scaling-stroke"
                  />
                  <rect
                    x={x(i) - dx / 2}
                    y={240 - volumeHeight}
                    width={dx}
                    height={volumeHeight}
                    stroke="none"
                    opacity=".6"
                  />
                  {v.previous && <circle cx={x(i)} cy={5} r={3.7} stroke="none" fill="var(--moon)" />}
                </g>
              )
            })}
            <line
              x1={x(index - start)}
              x2={x(index - start)}
              y1={0}
              y2={240}
              stroke="var(--secondary)"
              strokeDasharray="3 4"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          <input
            ref={slider}
            type="range"
            aria-label="查看本页交易日"
            aria-valuetext={row.date + ' 收盘 ' + yuan(row.closeFen) + ' 元'}
            min={0}
            max={points.length - 1}
            value={index}
            onChange={e => update(Number(e.target.value))}
            onPointerDown={event => {
              if (event.button !== 0 || !event.isPrimary) return
              event.preventDefault()
              event.currentTarget.focus({ preventScroll: true })
              const rect = event.currentTarget.getBoundingClientRect()
              const anchor = candleAt(count, (event.clientX - rect.x) / rect.width)
              update(start + anchor)
              event.currentTarget.setPointerCapture(event.pointerId)
              drag.current = {
                id: event.pointerId,
                x: event.clientX,
                width: rect.width,
                start: view,
                anchor,
              }
            }}
            onPointerMove={event => {
              const initial = drag.current
              if (!initial || initial.id !== event.pointerId) return
              const offset = ((initial.x - event.clientX) / initial.width) * initial.start.count
              const next = shiftCandles(initial.start, total, offset)
              if (next.first !== start) setView({ ...next, index: next.first + initial.anchor })
            }}
            onLostPointerCapture={event => {
              if (event.pointerId === drag.current?.id) drag.current = null
            }}
          />
        </div>
        <div className="date-axis" aria-hidden="true">
          {dates.map(i => (
            <span
              key={i}
              style={{ left: 'clamp(1.7rem, ' + (100 * x(i)) / width + '%, calc(100% - 1.7rem))' }}
            >
              {rows[i]!.date.slice(5)}
            </span>
          ))}
        </div>
      </div>
      <div className="day-legend">
        <span>
          {rows[0]!.date} 至 {rows.at(-1)!.date} · {rows.length} 根
        </span>
        <span className="spacer" />
        {nextChange >= 0 && nextChange !== index && (
          <button className="link" onClick={() => update(nextChange)}>
            定位更正
          </button>
        )}
        {total > minimumCandles && (
          <button
            className="link"
            onClick={() =>
              resize(
                count === total ? Math.min(80, Math.max(minimumCandles, Math.ceil(total / 2))) : total,
              )
            }
          >
            {count === total ? '放大查看' : '本页全览'}
          </button>
        )}
        <button className="link" disabled={index === 0} onClick={() => update(index - 1)}>
          前一日
        </button>
        <button
          className="link"
          disabled={index === points.length - 1}
          onClick={() => update(index + 1)}
        >
          后一日
        </button>
      </div>
      <p className="muted day-foot">
        点击或用方向键查价。{total > minimumCandles ? '滚轮缩放，拖动平移。' : ''}
        涨跌按文件前收计算。金点标出本版更正。当前行来自版本 #{row.revision}。
      </p>
      {editions.length > 1 && (
        <Compare points={points} index={index} current={current} editions={editions} jump={update} />
      )}
    </div>
  )
}
