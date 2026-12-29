import { useEffect, useMemo, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { LockKeyhole, X } from 'lucide-react'
import { percent, price, scaleFor } from '@stock/charts'
import type { Detail } from '@stock/contracts'
import { useDesktop } from '../../stores/session'
import { comparisonMetrics } from './comparisonMetrics'
import './comparison.css'

export function useComparisonFocus() {
  const { highlight: locked, setHighlight, compare, data } = useDesktop()
  const [preview, previewSymbol] = useState('')
  useEffect(() => {
    if (!compare) previewSymbol('')
  }, [compare])
  const active = compare && data.some(x => x.quote.symbol === preview) ? preview : compare ? locked : ''
  const clear = () => previewSymbol('')
  const actions = (symbol: string, row = false) => ({
    'aria-pressed': locked === symbol,
    'data-swatch': symbol,
    onMouseEnter: row ? undefined : () => previewSymbol(symbol),
    onMouseLeave: row ? undefined : clear,
    onFocus: () => previewSymbol(symbol),
    onBlur: clear,
    onClick: () => {
      clear()
      setHighlight(locked === symbol ? '' : symbol)
    },
  })
  return { active, locked, actions, clear, previewSymbol }
}

type Focus = ReturnType<typeof useComparisonFocus>

function step(event: KeyboardEvent<HTMLElement>) {
  if (!(event.target instanceof HTMLButtonElement) || event.nativeEvent.isComposing) return
  const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
  if (!by) return
  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-swatch]'))
  const i = buttons.indexOf(event.target)
  if (i < 0) return
  event.preventDefault()
  event.stopPropagation()
  buttons[(i + by + buttons.length) % buttons.length]?.focus()
}

function Swatch({ index }: { index: number }) {
  return (
    <svg className="compare-swatch" aria-hidden width="29" height="12" viewBox="0 0 29 12">
      <path
        d="M0 6H23"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeDasharray={['none', '5 3', '1 3', '7 3 1 3'][index]}
      />
      <g fill="currentColor">
        {index === 0 && <circle cx="25" cy="6" r="3.25" />}
        {index === 1 && <rect x="22" y="3" width="6" height="6" rx=".8" />}
        {index === 2 && <path d="M25 2L29 6L25 10L21 6Z" />}
        {index === 3 && (
          <circle cx="25" cy="6" r="3" strokeWidth="1.8" stroke="currentColor" fill="var(--paper)" />
        )}
      </g>
    </svg>
  )
}

function rate(value: number | null) {
  if (value == null)
    return (
      <span className="muted" title="无可用参考收盘价">
        —
      </span>
    )
  return <span className={value > 0 ? 'up' : value < 0 ? 'down' : ''}>{percent(value)}</span>
}

export function ComparisonHeader({ focus, children }: { focus: Focus; children: ReactNode }) {
  const d = useDesktop()
  const { data, at, item } = d
  const scale = useMemo(() => scaleFor(data, '1d'), [data])
  return (
    <div className="compare-header">
      <div className="compare-heading">
        <h1
          data-testid="headline"
          aria-label={`比较 ${data.length} 只，以 ${item!.quote.name} 为主，${at}`}
        >
          比较 {data.length} 只
        </h1>
        <div className="quote-context">{children}</div>
        <button className="link" onClick={() => d.selectComparison([])}>
          <X size={13} />
          退出比较
        </button>
      </div>
      <div className="comparison" role="group" aria-label="比较图例" onKeyDown={step}>
        {data.map(({ quote }, i) => (
          <button
            key={quote.symbol}
            {...focus.actions(quote.symbol)}
            data-active={focus.active === quote.symbol}
            title={focus.locked === quote.symbol ? '取消锁定' : '锁定这条曲线'}
          >
            <Swatch index={i} />
            {quote.name}
            {rate(comparisonMetrics(data[i]!, at).today)}
            {focus.locked === quote.symbol && <LockKeyhole size={11} aria-label="已锁定" />}
          </button>
        ))}
        <span className="comparison-tip">
          共同尺度 ±{scale}% · 单击图例{focus.locked ? '解锁' : '锁定'}
        </span>
      </div>
    </div>
  )
}

function ResultRow({
  item,
  at,
  index,
  focus,
}: {
  item: Detail
  at: string
  index: number
  focus: Focus
}) {
  const { quote } = item
  const { today, five, twenty, volumeRatio, toLimit } = comparisonMetrics(item, at)
  const pinned = focus.locked === quote.symbol
  return (
    <tr
      onMouseEnter={() => focus.previewSymbol(quote.symbol)}
      onMouseLeave={focus.clear}
      data-active={focus.active === quote.symbol}
      data-symbol={quote.symbol}
    >
      <th scope="row">
        <button
          {...focus.actions(quote.symbol, true)}
          aria-label={`${pinned ? '取消锁定' : '锁定'}${quote.name}曲线`}
          title={quote.symbol}
        >
          <Swatch index={index} />
          {quote.name}
        </button>
      </th>
      <td data-title="现价" title={'最近报价 ' + quote.time}>
        {price(quote.price)}
      </td>
      <td data-title="今天">{rate(today)}</td>
      <td data-title="5 日">{rate(five)}</td>
      <td data-title="20 日">{rate(twenty)}</td>
      <td data-title="量比" title={volumeRatio === null ? '缺少日线、有效均量或已交易时长' : undefined}>
        {volumeRatio === null ? '—' : volumeRatio.toFixed(2)}
      </td>
      <td
        data-title="距涨停"
        title={toLimit === null ? '暂无适用的涨停价' : '涨停价 ' + price(item.limitUp) + ' 元'}
      >
        {toLimit === null ? '—' : toLimit === 0 ? '涨停' : toLimit.toFixed(2) + '%'}
      </td>
      <td data-title="演示记录">{item.reason}</td>
    </tr>
  )
}

export function ComparisonTable({ focus }: { focus: Focus }) {
  const { data, at } = useDesktop()
  const missing = data.filter(item => !item.comparison).map(item => item.quote.name)
  return (
    <section className="compare-summary" aria-label="比较读数">
      <table className="compare-table" aria-label={'同一时刻 · ' + at + ' · 分时比较'} onKeyDown={step}>
        <thead>
          <tr>
            {['名称', '现价', '今天', '5 日', '20 日', '量比', '距涨停', '团队与委托 · 演示'].map(
              title => (
                <th key={title} scope="col">
                  {title}
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody>
          {data.map((item, index) => (
            <ResultRow key={item.quote.symbol} item={item} at={at} index={index} focus={focus} />
          ))}
        </tbody>
      </table>
      <details className="compare-method">
        <summary>
          计算口径 · 不复权{missing.length ? '　' + missing.join('、') + '缺日线，相关项留空' : ''}
        </summary>
        <p>
          现价为截至 {at} 的最近报价，单位元。今天、5 日、20 日的分母分别为昨收、5 和 20
          个交易日前的收盘价。距涨停按涨停价相对现价的涨幅计算。
        </p>
        <p>
          量比用当日累计成交股数除以前 5 个交易日平均成交股数，再除以已交易秒数占全天 14,400
          秒的比例。午休与盘后不计时。缺少历史值、均量为零或刚开盘尚未经过一秒时保留空值。
        </p>
      </details>
    </section>
  )
}
