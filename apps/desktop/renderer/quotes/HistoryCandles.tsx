import { memo, useMemo, useState } from 'react'
import { indices } from '@stock/contracts'
import { Segmented } from '@stock/ui'
import { buckets, pageBounds, type Bin, type Step, type Series } from './candles'
import { closing as normal } from './SessionCompare'
import { displayPrice, forward } from './longHistory'
import './candles.css'

const steps = [
  ['day', '日 K'],
  ['week', '周 K'],
  ['month', '月 K'],
] as const
const scales = [
  ['20', '20 格'],
  ['40', '40 格'],
  ['80', '80 格'],
] as const

const span = (b: Bin) => (b.start === b.end ? b.start : b.start + ' 至 ' + b.end)
function reasons(b: Bin) {
  return [
    b.outside ? `首段少 ${b.outside} 日` : '',
    b.missing.length ? `缺 ${b.missing.length} 个开市日` : '',
    b.pending ? `尚未结束 · ${b.pending} 个开市日未到截止范围` : '',
    b.unknown ? '日历待核' : '',
  ]
    .filter(Boolean)
    .join('，')
}
const labels = { open: '开', high: '高', low: '低', last: '收' } as const
const columns = Object.keys(labels) as (keyof typeof labels)[]
function closing(q: Series, n: number) {
  return q.kind === 'long' ? displayPrice(q, n) + ' 元' : normal(q, n)
}
function readout(b: Bin, q: Series) {
  const p = b.prices
  return span(b) + '，' + (p ? columns.map(k => labels[k] + closing(q, p[k])).join('，') : reasons(b))
}
const Sticks = memo(function Sticks({
  cells,
  lower,
  upper,
}: {
  cells: Bin[]
  lower: number
  upper: number
}) {
  const y = (n: number) => 10 + (176 * (upper - n)) / (upper - lower)
  const step = 800 / cells.length,
    body = Math.min(22, step * 0.57)
  return (
    <g>
      {cells.map((cell, i) => {
        const p = cell.prices,
          x = (i + 0.5) * step
        if (!p)
          return (
            <rect
              key={cell.start}
              className="candle-gap"
              x={i * step + 1}
              y="0"
              width={step - 2}
              height="196"
            />
          )
        const direction = p.last > p.open ? 'up' : p.last < p.open ? 'down' : 'flat'
        const open = y(p.open),
          close = y(p.last)
        return (
          <g className={'candle-bar ' + direction} data-shape={direction} key={cell.start}>
            <path vectorEffect="non-scaling-stroke" d={`M${x},${y(p.high)}V${y(p.low)}`} />
            {p.last === p.open ? (
              <line
                vectorEffect="non-scaling-stroke"
                x1={x - body / 2}
                x2={x + body / 2}
                y1={open}
                y2={open}
              />
            ) : (
              <rect
                vectorEffect="non-scaling-stroke"
                x={x - body / 2}
                width={body}
                y={Math.min(open, close)}
                height={Math.max(1, Math.abs(close - open))}
              />
            )}
          </g>
        )
      })}
    </g>
  )
})

function Inspect({ bins, q }: { bins: Bin[]; q: Series }) {
  const n = bins.length
  const [pos, move] = useState(n - 1)
  const [scale, zoom] = useState<'20' | '40' | '80'>('40')
  const width = Number(scale)
  const { start, end } = pageBounds(n, pos, width)
  const cells = useMemo(() => bins.slice(start, end), [bins, start, end])
  const bars = cells.flatMap(c => (c.prices ? [c.prices] : []))
  const top = bars.length ? Math.max(...bars.map(b => b.high)) : 0
  const bottom = bars.length ? Math.min(...bars.map(b => b.low)) : 0
  const flat = top === bottom
  const cell = bins[pos]!
  const p = cell.prices
  const step = 800 / cells.length
  const locate = (target: SVGSVGElement, x: number) => {
    const box = target.getBoundingClientRect()
    if (!box.width) return
    move(
      start +
        Math.max(0, Math.min(cells.length - 1, Math.floor(((x - box.left) * cells.length) / box.width))),
    )
  }
  return (
    <>
      <div className="ohlc-nav">
        <Segmented label="每页格数" value={scale} options={scales} onChange={zoom} />
        <div>
          <button type="button" className="link" disabled={!start} onClick={() => move(start - 1)}>
            上一页
          </button>
          <span>
            {start + 1}–{end} / {n}
          </span>
          <button
            type="button"
            className="link"
            disabled={end === n}
            onClick={() => move(Math.min(n - 1, end + width - 1))}
          >
            下一页
          </button>
        </div>
      </div>
      <figure className="ohlc-figure">
        <figcaption>
          <b>{span(cell)}</b>
          {p ? (
            columns.map(k => (
              <span key={k}>
                {labels[k]} {closing(q, p[k])}
              </span>
            ))
          ) : (
            <span className="daily-alert">{reasons(cell)} · 留空</span>
          )}
        </figcaption>
        <div className="ohlc-plot">
          <svg
            viewBox="0 0 800 196"
            preserveAspectRatio="none"
            aria-hidden="true"
            onPointerMove={e => {
              if (e.pointerType === 'mouse' || e.buttons === 1) locate(e.currentTarget, e.clientX)
            }}
            onPointerDown={e => {
              if (e.button === 0) locate(e.currentTarget, e.clientX)
            }}
          >
            <rect className="candle-band" x={(pos - start) * step} width={step} height="196" />
            {[10, 54, 98, 142, 186].map(y => (
              <line
                vectorEffect="non-scaling-stroke"
                className="candle-grid"
                key={y}
                x1="0"
                x2="800"
                y1={y}
                y2={y}
              />
            ))}
            <Sticks cells={cells} upper={flat ? top + 1 : top} lower={flat ? bottom - 1 : bottom} />
            <line
              vectorEffect="non-scaling-stroke"
              className="candle-cursor"
              x1={(pos - start + 0.5) * step}
              x2={(pos - start + 0.5) * step}
              y1="0"
              y2="196"
            />
          </svg>
          {bars.length > 0 ? (
            <div className={flat ? 'ohlc-axis flat' : 'ohlc-axis'}>
              <span>{closing(q, top)}</span>
              {!flat && <span>{closing(q, bottom)}</span>}
            </div>
          ) : (
            <span className="ohlc-none">本页均不完整</span>
          )}
        </div>
        <div className="ohlc-dates">
          <span>{cells[0]!.start}</span>
          <span>{cells.at(-1)!.end}</span>
        </div>
        <input
          type="range"
          min="1"
          max={n}
          step="1"
          value={pos + 1}
          onChange={e => move(e.currentTarget.valueAsNumber - 1)}
          aria-label="历史 K 线位置"
          aria-valuetext={readout(cell, q)}
        />
        <div className="ohlc-meta">
          <span>
            本格已取 {cell.observed} / {cell.openDays} 个已知开市日
          </span>
          {p ? (
            <strong className={p.last > p.open ? 'up' : p.last < p.open ? 'down' : ''}>
              {p.last > p.open ? '收高于开' : p.last < p.open ? '收低于开' : '开收相同'}
            </strong>
          ) : null}
        </div>
        {cell.missing.length > 0 && <p className="daily-alert">缺行日期　{cell.missing.join('、')}</p>}
      </figure>
    </>
  )
}

export default function HistoryCandles({ q, other }: { q: Series; other?: Series }) {
  const [step, select] = useState<Step>('day')
  const view = useMemo(() => buckets(q, other, step), [q, other, step])
  const title = q.kind === 'index' ? indices[q.symbol] + ' ' + q.symbol : q.symbol
  return (
    <section className="ohlc" aria-label="历史 K 线">
      <div className="ohlc-head">
        <b>{title}</b>
        <Segmented label="历史周期" options={steps} value={step} onChange={select} />
      </div>
      <p role="status">
        按{q.kind === 'long' && forward(q) ? '比例前复权' : '不复权'}日线核对 {view.days} 日 · 已画{' '}
        {view.drawn} 格 · 留空 {view.bins.length - view.drawn} 格
        {(q.stale || q.degraded) && (
          <span className="daily-alert">
            {q.stale ? ' · 旧缓存' : ''}
            {q.degraded ? ' · 服务降级' : ''}
          </span>
        )}
      </p>
      {view.bins.length ? (
        <Inspect key={step} bins={view.bins} q={q} />
      ) : (
        <p>没有截止范围内、可核对交易日的日线。</p>
      )}
      <p>
        空心表示收高于开，实心表示收低于开，横线表示开收相同。阴影标出不完整的周期。可在图上移动指针，或用滑块和左右键逐格查看。
      </p>
      <p>
        只看 {view.before} 前本标的已返回的历史，排除当天及以后 {view.ignored} 条、未核对日历{' '}
        {view.outsideCalendar}{' '}
        条。周一至周日、自然月按开市日合成，首尾不足或中途缺行都留空。缺行不能确认停牌。
      </p>
    </section>
  )
}
