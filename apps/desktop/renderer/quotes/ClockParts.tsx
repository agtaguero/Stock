import { useRef } from 'react'
import { count } from './DayChart'
import { failures, seconds, spanLabel, type Ages, type Slice } from './freshness'

export const modes = [
  ['0', '每秒'],
  ['1', '每 5 秒'],
  ['2', '每 30 秒'],
] as const
export type Mode = (typeof modes)[number][0]
export const descriptions = [
  '持仓复核 · 仅看价格，不含盘口深度',
  '当前页与自选 · 不含绘图和屏幕等待',
  '初筛试算 · 单股无法验证全市场耗时',
]
const names = {
  absent: '尚无记录',
  stale: '价格过期',
  halted: '标记停牌',
  incomplete: '证据不全',
  conflict: '记录冲突',
}

export function Distribution({ label, data }: { label: string; data: Ages }) {
  return (
    <div className="fresh-distribution">
      <strong>{label}</strong>
      {data ? (
        <>
          <span>{count(data.count)} 个样本</span>
          <span>中位 {seconds(data.p50)}</span>
          <span>P95 {seconds(data.p95)}</span>
          <span>P99 {seconds(data.p99)}</span>
          <span>最久 {seconds(data.maximum)}</span>
        </>
      ) : (
        <span>没有可计时样本</span>
      )}
    </div>
  )
}

export function Breakdown({ slice }: { slice: Slice }) {
  return (
    <div className="fresh-break">
      {failures.map(k => (
        <span key={k}>
          {names[k]} <b>{count(slice[k])}</b>
        </span>
      ))}
    </div>
  )
}

export function SpanPicker({
  numbers,
  label,
  i,
  choose,
}: {
  numbers: number[]
  label: string
  i: number
  choose: (index: number) => void
}) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  const worst = Math.max(...numbers)
  return (
    <div className="fresh-spans" role="radiogroup" aria-label="检查时段">
      {numbers.map((missed, index) => {
        return (
          <button
            key={index}
            type="button"
            ref={el => {
              buttons.current[index] = el
            }}
            role="radio"
            aria-checked={i === index}
            aria-label={spanLabel(index) + '，' + label + ' ' + missed + ' 次'}
            tabIndex={i === index ? 0 : -1}
            data-fail={missed > 0}
            data-worst={missed === worst && worst > 0}
            onClick={() => choose(index)}
            onKeyDown={e => {
              const next: Record<string, number> = {
                ArrowLeft: i - 1,
                ArrowUp: i - 1,
                ArrowRight: i + 1,
                ArrowDown: i + 1,
                Home: 0,
                End: 15,
              }
              if (!Object.hasOwn(next, e.key) || e.nativeEvent.isComposing) return
              e.preventDefault()
              e.stopPropagation()
              const j = (next[e.key] + 16) % 16
              choose(j)
              buttons.current[j]?.focus()
            }}
          >
            <span>{spanLabel(index, true)}</span>
            <b>{missed}</b>
          </button>
        )
      })}
    </div>
  )
}
