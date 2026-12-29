import type { Bar } from '@stock/contracts'
import { ChevronLeft, ChevronRight, Minus, Plus, Table2 } from 'lucide-react'
import { IconButton } from '@stock/ui'
import { price } from './axis'
import type { useCandles } from './useCandles'
import { minimumCandles, shiftCandles, zoomCandles } from './viewport'

type Candles = ReturnType<typeof useCandles>

export function CandleControls({ candles, onTable }: { candles: Candles; onTable: () => void }) {
  const { view, total, save } = candles
  const { first, count } = view
  const rows = candles.series[0]!.bars
  const start = rows[0]!.time.slice(0, 10)
  const through = rows.at(-1)!.time.slice(0, 10)
  const step = Math.max(1, Math.round(count / 3))
  const recent = candles.initialCount
  const latest = first + count === total
  return (
    <div className="candle-controls">
      <span className="candle-range">
        {start} — {through} · {count} 根
      </span>
      <div role="group" aria-label="调整 K 线视野">
        <IconButton
          label="向前平移"
          disabled={!first}
          onClick={() => save(shiftCandles(view, total, -step))}
        >
          <ChevronLeft size={15} />
        </IconButton>
        <IconButton
          label="向后平移"
          disabled={latest}
          onClick={() => save(shiftCandles(view, total, step))}
        >
          <ChevronRight size={15} />
        </IconButton>
        <IconButton
          label="缩小图表"
          disabled={count === total}
          onClick={() => save(zoomCandles(view, total, 1.25, latest ? 1 : 0.5))}
        >
          <Minus size={15} />
        </IconButton>
        <IconButton
          label="放大图表"
          disabled={count <= minimumCandles}
          onClick={() => save(zoomCandles(view, total, 0.8, latest ? 1 : 0.5))}
        >
          <Plus size={15} />
        </IconButton>
        <button
          type="button"
          disabled={latest}
          title="保持根数，回到最新"
          onClick={() => save({ first: total - count, count })}
        >
          最新
        </button>
        <button
          type="button"
          disabled={count === total}
          onClick={() => save({ first: 0, count: total })}
        >
          全部
        </button>
        <button
          type="button"
          title="还原图表"
          aria-label="还原图表"
          onClick={() => save({ first: total - recent, count: recent }, null)}
        >
          还原
        </button>
        <IconButton label="查看图表数据表" onClick={onTable}>
          <Table2 size={15} />
        </IconButton>
      </div>
    </div>
  )
}

export function ReferenceControl({ candles, label }: { candles: Candles; label: string }) {
  const { basis, series, view, save } = candles
  if (!basis) return null
  const bars = series[0]!.bars
  const index = bars.indexOf(basis)
  const last = bars.length - (bars.at(-1)?.complete ? 1 : 2)
  const basisText = (bar: Bar) =>
    bar.time.slice(0, 10) +
    (label === '日 K' ? '' : ' 起') +
    (bar.complete ? ' 收盘 ' + price(bar.close) : ' 开盘 ' + price(bar.open))
  return (
    <div className="reference-caption candle-caption">
      <span>{label} · 不复权</span>
      {last >= 1 ? (
        <div
          role="slider"
          aria-label="K 线参考日"
          tabIndex={0}
          aria-valuemin={1}
          aria-valuemax={last + 1}
          aria-valuenow={index + 1}
          aria-valuetext={basisText(basis)}
          title="单击已收齐的 K 线，或在这里用左右键选择参考日"
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return
            const step = {
              ArrowLeft: index - 1,
              ArrowRight: index + 1,
              ArrowDown: index - 1,
              ArrowUp: index + 1,
              Home: 0,
              End: last,
            }[e.key]
            if (step === undefined) return
            e.preventDefault()
            e.stopPropagation()
            save(view, bars[Math.max(0, Math.min(last, step))]!.time)
          }}
        >
          参考 {basisText(basis)}
        </div>
      ) : (
        <span>参考 {basisText(basis)}</span>
      )}
      {!bars.at(-1)?.complete && <span>末根未收齐</span>}
      <span className="candle-tip">滚轮缩放 · 拖动平移 · 单击选参考</span>
    </div>
  )
}
