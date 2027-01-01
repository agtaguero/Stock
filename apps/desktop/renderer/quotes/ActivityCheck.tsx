import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { activityUnits, type OnlineQuote, type ReferenceHistory } from '@stock/contracts'
import { dayActivity, activityGap } from './dayActivity'
import { useFreshDetails } from './useFreshDetails'
import './activity.css'

type Report = NonNullable<ReturnType<typeof dayActivity>>
type Props = { quote: OnlineQuote; history: ReferenceHistory }
const printed = (n: number | null) =>
  activityUnits(n) === null ? '—' : n!.toLocaleString('zh-CN', { maximumFractionDigits: 8 })
const bandText = {
  same: '金额原数相同',
  ppm: '相对差小于百万分之一',
  bp: '相对差至少百万分之一，小于万分之一',
  percent: '相对差至少万分之一，小于 1%',
  large: '相对差至少 1%',
  missing: '缺项或精度不足',
  zero: '含零，未比较',
}
const boundsText = {
  inside: '在当日高低价之间（含两端）',
  outside: '超出当日高低价，需复核统计口径',
  missing: '缺项或精度不足',
  zero: '含零，未检查',
}
function summaryLine(label: string, values: Report['summary']['direct']) {
  const total = values.same + values.small + values.different
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        {total ? (
          <>
            <b>{values.same}</b> / {total} 日
          </>
        ) : (
          '无可比日'
        )}
      </dd>
      <dd>
        缺 {values.missing} · 含零 {values.zero}
      </dd>
    </div>
  )
}
function Pair({
  title,
  first,
  unit,
  second,
  note,
}: {
  title: string
  first: number | null
  unit: string
  second: number | null
  note: string
}) {
  return (
    <div className="activity-pair">
      <strong>{title}</strong>
      <dl>
        <div>
          <dt>A股数据 API（{unit}）</dt>
          <dd>{printed(first)}</dd>
        </div>
        <div>
          <dt>TickFlow 原数</dt>
          <dd>{printed(second)}</dd>
        </div>
        <div>
          <dt>后者减前者</dt>
          <dd>{activityGap(first, second)}</dd>
        </div>
      </dl>
      <span>{note}</span>
    </div>
  )
}
function Review({ quote, history }: Props) {
  const [filter, change] = useState('all')
  const [picked, pick] = useState('')
  const report = dayActivity(quote, history)
  if (!report) return <p role="alert">日期或来源不符，不能复核量额。</p>
  const { summary: s, rows } = report
  const subset = rows.filter(r => {
    if (filter === 'diff') return [r.direct, r.cash].some(x => x === 'small' || x === 'different')
    if (filter === 'empty') return [r.direct, r.cash].some(x => x === 'missing' || x === 'zero')
    if (filter === 'bounds') return r.bounds === 'outside'
    return true
  })
  const i = Math.max(
    0,
    subset.findIndex(r => r.date === picked),
  )
  const row = subset[i]
  const b = s.bounds
  return (
    <section aria-label="历史成交量额复核" className="activity-grid">
      <dl className="activity-stats">
        {summaryLine('成交量数值相同', s.direct)}
        {summaryLine('手数 × 100 后相同', s.scaled)}
        {summaryLine('成交额数值相同', s.cash)}
      </dl>
      <p>
        仅看 {s.paired} 个共同日。分母只计两边均为正数的日期。A股数据 API 按手、元计。TickFlow
        量额单位待核，第二项以每手 100 股试算。
      </p>
      <p>
        成交额数值不等、相对差小于万分之一的有 {s.bands.ppm + s.bands.bp} 日。相对差以 A股数据 API
        的成交额为分母，按差额的绝对值计算。
      </p>
      <p>
        用 A股数据 API 的量额估算，均价在当日高低价之间 {b.inside} 日，超出 {b.outside} 日，未查{' '}
        {b.zero + b.missing} 日。
      </p>
      <div className="activity-choose">
        <select
          aria-label="筛选量额日"
          value={filter}
          onChange={e => {
            pick('')
            change(e.target.value)
          }}
        >
          <option value="all">全部共同日</option>
          <option value="diff">量或额数值不同</option>
          <option value="empty">缺项或含零</option>
          <option value="bounds">估算均价超出范围</option>
        </select>
        {row && (
          <div>
            <button
              type="button"
              aria-label="较早一日"
              disabled={i === subset.length - 1}
              onClick={() => pick(subset[i + 1].date)}
            >
              <ChevronLeft size={16} />
            </button>
            <select aria-label="量额核对日期" value={row.date} onChange={e => pick(e.target.value)}>
              {subset.map(r => (
                <option value={r.date} key={r.date}>
                  {r.date}
                </option>
              ))}
            </select>
            <button
              type="button"
              aria-label="较晚一日"
              disabled={i === 0}
              onClick={() => pick(subset[i - 1].date)}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        )}
      </div>
      {row ? (
        <div aria-live="polite" className="activity-date">
          <p>
            <b>{row.date}</b> · {row.pricesMatch ? '四价一致' : '四价有差异'} · 筛选后共 {subset.length}{' '}
            日
          </p>
          <div className="activity-read">
            <Pair
              title="成交量"
              first={row.lots}
              unit="手"
              second={row.volume}
              note={
                row.direct === 'missing'
                  ? '缺项或精度不足'
                  : row.direct === 'zero'
                    ? '含零，未比较'
                    : row.direct === 'same'
                      ? '直接比较时相同，单位待核'
                      : row.scaled === 'same'
                        ? '手数 × 100 后数值相同'
                        : row.scaled === 'small'
                          ? '手数 × 100 后差值不足 100，仍有差异'
                          : '手数 × 100 后差值至少 100'
              }
            />
            <Pair
              title="成交额"
              first={row.yuan}
              unit="元"
              second={row.amount}
              note={bandText[row.band]}
            />
          </div>
          <p>A股数据 API 估算均价（成交额 ÷ 股数）{boundsText[row.bounds]}。</p>
        </div>
      ) : (
        <p role="status">当前筛选没有符合条件的日期。</p>
      )}
      <p>这里按原数值核对，无法据此确定单位、精度或差异原因。不会修订报价，也不推断停牌。</p>
    </section>
  )
}
export function ActivityCheck(props: Props) {
  const visit = useFreshDetails()
  return (
    <details className="activity-check" open={visit.open} onToggle={visit.onToggle}>
      <summary onClick={visit.onClick}>核对成交量与成交额</summary>
      {visit.open && <Review key={visit.generation} {...props} />}
    </details>
  )
}
