import { useState } from 'react'
import type { DailyPoint } from '@stock/contracts'
import { changes, move, whole, yuan } from './values'

const priceLabels = ['开盘', '最高', '最低', '前收', '成交股数', '成交额（元）']
export function DailyChart({ points }: { points: DailyPoint[] }) {
  const [index, pick] = useState(points.length - 1)
  const [limit, setLimit] = useState(80)
  const start = Math.max(0, Math.min(points.length - limit, index - Math.floor(limit / 2)))
  const rows = points.slice(start, start + limit)
  const row = points[Math.min(index, points.length - 1)]
  if (!row || !rows.length) return null
  const high = Math.max(...rows.map(v => v.highFen))
  const low = Math.min(...rows.map(v => v.lowFen))
  const maxVolume = Math.max(...rows.map(v => v.volumeShares))
  const width = 810
  const step = width / rows.length
  const dx = Math.min(16, Math.max(1.2, step * 0.66))
  const x = (i: number) => (i + 0.5) * step
  const y = (num: number) => (high === low ? 95 : 12 + (164 * (high - num)) / (high - low))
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
    pick(Math.max(0, Math.min(next, points.length - 1)))
  }
  return (
    <div className="day-chart">
      <div className="daily-title">
        <div>
          <b>{row.name || row.symbol}</b> {row.name && row.symbol} <span>· {row.date} 收盘</span>
        </div>
        <strong className={tone}>
          {yuan(row.closeFen)} <small>{move(row.closeFen, row.preCloseFen)}</small>
        </strong>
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
      <div className="local-price">
        <div className="price-axis">
          <span>{yuan(high)}</span>
          <span>{yuan(low)}</span>
          <span>成交量</span>
        </div>
        <svg viewBox="0 0 810 242" preserveAspectRatio="none" aria-hidden="true">
          {[12, 53, 94, 135, 176, 192, 240].map(n => (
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
                <path d={`M${x(i)},${y(v.highFen)} V${y(v.lowFen)}`} vectorEffect="non-scaling-stroke" />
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
          type="range"
          aria-label="查看本页交易日"
          aria-valuetext={row.date + ' 收盘 ' + yuan(row.closeFen) + ' 元'}
          min={0}
          max={points.length - 1}
          value={index}
          onChange={e => update(Number(e.target.value))}
          onPointerDown={event => {
            if (event.button !== 0) return
            event.preventDefault()
            event.currentTarget.focus({ preventScroll: true })
            const rect = event.currentTarget.getBoundingClientRect()
            update(
              start +
                Math.min(
                  rows.length - 1,
                  Math.floor(((event.clientX - rect.x) / rect.width) * rows.length),
                ),
            )
          }}
        />
      </div>
      <div className="day-legend">
        <span>
          {rows[0]!.date} 至 {rows.at(-1)!.date} · {rows.length} 根
        </span>
        <span className="spacer" />
        {points.length > 80 && (
          <button className="link" onClick={() => setLimit(limit === 80 ? points.length : 80)}>
            {limit === 80 ? '本页全览' : '放大到 80 根'}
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
        点击蜡烛或使用方向键查价。涨跌按文件前收计算。金点标出本版更正。当前行来自版本 #{row.revision}。
      </p>
    </div>
  )
}
