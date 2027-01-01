import { useMemo, useState } from 'react'
import type { OnlineQuote, SessionStock } from '@stock/contracts'
import type { RawDays } from './dayReferenceReview'
import {
  formatUnits,
  historyPairs,
  tablePair,
  precisionCounts,
  rangeCounts,
  type Pair,
  type Gap,
} from './activityPrecision'
import './activity-precision.css'

const outcomes = {
  same: '换算后相同',
  missing: '缺项，未试算',
  zero: '含零，未试算',
  invalid: '精度待核，未试算',
  both: '去尾与四舍五入都能吻合',
  cut: '仅去尾吻合',
  round: '仅四舍五入吻合',
  neither: '两种取整均不吻合',
}
const bounds = { inside: '区间内', outside: '超出区间', unknown: '未核对' }

function GapCard({ diff, volume = false }: { diff: Gap; volume?: boolean }) {
  const { first, file, delta, outcome } = diff
  const display = (v: Gap['file'], places: number, unit: string, minimum = 0) =>
    formatUnits(v, places, minimum) + (typeof v === 'number' ? ' ' + unit : '')
  const standard = (v: Gap['file']) => display(v, volume ? 0 : 2, volume ? '股' : '元', volume ? 0 : 2)
  return (
    <div className="precision-card" data-outcome={outcome}>
      <div className="precision-line">
        <strong>{volume ? '成交量' : '成交额'}</strong>
        <b className="precision-delta">
          {delta === null ? '差额待核' : (delta > 0 ? '+' : '') + standard(delta)}
        </b>
      </div>
      <dl>
        <div>
          <dt>A股数据</dt>
          <dd>{display(first, 2, volume ? '手' : '元', volume ? 0 : 2)}</dd>
          {volume && typeof first === 'number' && <dd>{standard(first)}</dd>}
        </div>
        <div>
          <dt>发财树</dt>
          <dd>{display(file, volume ? 2 : 5, volume ? '手' : '千元')}</dd>
          {typeof file === 'number' && <dd>{standard(file)}</dd>}
        </div>
      </dl>
      <p>{outcomes[outcome]}</p>
    </div>
  )
}

function Day({ row }: { row: Pair }) {
  return (
    <article aria-label="量额差额" className="precision-day" aria-live="polite">
      <div className="precision-line">
        <strong>{row.date}</strong>
        <span>{row.prices ? '开高低收一致' : '开高低收有差异'}</span>
      </div>
      <div className="precision-grid">
        <GapCard diff={row.volume} volume />
        <GapCard diff={row.amount} />
      </div>
      <p>
        用成交额除以股数，核对均价是否落在当日高低价之间。A股数据 · {bounds[row.primary]}，发财树 ·{' '}
        {bounds[row.secondary]}。
      </p>
    </article>
  )
}
function Legend() {
  return (
    <p className="precision-explain">
      差额为发财树减 A股数据。每手 100
      股。发财树以千元计额，不含盘后成交。只对两边均为正数的差异试算，把发财树一侧取到整手或整元，恰好一半时向上舍入。吻合也不能确定原因。
    </p>
  )
}
function Tally({ rows, field }: { rows: Pair[]; field: 'volume' | 'amount' }) {
  const c = precisionCounts(rows, field)
  const volume = field === 'volume'
  return (
    <div className="precision-tally" data-field={field}>
      <div className="precision-line">
        <strong>{volume ? '成交量' : '成交额'}</strong>
        <b>可比 {c.comparable} 天</b>
      </div>
      <p>
        相同 {c.same} · 发财树较大 {c.higher} · 较小 {c.lower}
      </p>
      <p>
        含零 {c.zero} · 缺项 {c.missing} · 精度待核 {c.invalid}
      </p>
      <p>
        相差至少{volume ? '一手' : '一元'} {c.large}
      </p>
      <p>
        均吻合 {c.both} · 仅去尾 {c.cut} · 仅四舍五入 {c.round} · 均不吻合 {c.neither}
      </p>
    </div>
  )
}
const groups = {
  all: '全部共同日',
  different: '量或额不同',
  apart: '两种取整均不吻合',
  missing: '有缺项、精度待核或零',
  outside: '估算均价超界',
}
type Group = keyof typeof groups
function Summary({ rows }: { rows: Pair[] }) {
  const [group, select] = useState<Group>('all')
  const [date, choose] = useState('')
  const counts = rows.filter(row => row.prices).length
  const subsets = {
    all: rows,
    different: rows.filter(r => !!r.volume.delta || !!r.amount.delta),
    apart: rows.filter(r => r.volume.outcome === 'neither' || r.amount.outcome === 'neither'),
    missing: rows.filter(r => r.volume.delta === null || r.amount.delta === null),
    outside: rows.filter(r => r.primary === 'outside' || r.secondary === 'outside'),
  }
  const list = subsets[group]
  const index = Math.max(
    0,
    list.findIndex(r => r.date === date),
  )
  const current = list[index]
  return (
    <>
      <p className="precision-count">
        共同 {rows.length} 天 · 四价相同 {counts}{' '}
        天。只看两次查询之前已结束的原价日线。下方筛选不改变合计。
      </p>
      <div className="precision-grid">
        <Tally rows={rows} field="volume" />
        <Tally rows={rows} field="amount" />
      </div>
      {(['primary', 'secondary'] as const).map(k => {
        const c = rangeCounts(rows, k)
        return (
          <p className="precision-range" key={k} data-field={k}>
            {k === 'primary' ? 'A股数据' : '发财树'}均价 · 区间内 {c.inside} · 超界 {c.outside} · 未核对{' '}
            {c.unknown}
          </p>
        )
      })}
      <div className="precision-filter">
        <label>
          量额筛选
          <select
            value={group}
            onChange={e => {
              select(e.target.value as Group)
              choose('')
            }}
          >
            {(Object.keys(groups) as Group[]).map(k => (
              <option value={k} key={k}>
                {groups[k]}（{subsets[k].length}）
              </option>
            ))}
          </select>
        </label>
        <label>
          量额日期
          <select disabled={!current} value={current?.date ?? ''} onChange={e => choose(e.target.value)}>
            {list.map(r => (
              <option value={r.date} key={r.date}>
                {r.date}
              </option>
            ))}
            {!current && <option value="">无记录</option>}
          </select>
        </label>
        <button
          type="button"
          className="button"
          disabled={index === 0}
          onClick={() => choose(list[index - 1].date)}
        >
          前一条
        </button>
        <button
          type="button"
          className="button"
          disabled={index + 1 >= list.length}
          onClick={() => choose(list[index + 1].date)}
        >
          后一条
        </button>
      </div>
      {current ? <Day row={current} /> : <p role="status">没有符合的日期，可选择全部共同日。</p>}
    </>
  )
}

export function ActivityPrecision({ quote, raw }: { quote: OnlineQuote; raw: RawDays }) {
  const rows = useMemo(() => historyPairs(quote, raw), [quote, raw])
  return (
    <details className="precision">
      <summary>量额差异 · {rows.length} 个共同日</summary>
      {rows.length ? (
        <div className="precision-panel">
          <p>
            只核对当前股票。
            {quote.evidence.identity === 'request-only'
              ? '主日线未回显代码，按请求关联。'
              : quote.evidence.identity === 'code-only'
                ? '主日线只回显六位代码。'
                : ''}
            {quote.stale || quote.degraded ? '主日线有旧缓存或服务降级标记。' : ''}
          </p>
          <Summary rows={rows} />
          <Legend />
        </div>
      ) : (
        <p>没有可按同一股票、同一历史日核对的记录。</p>
      )}
    </details>
  )
}

export function TablePrecision({
  entry,
  date,
  quote,
}: {
  entry: SessionStock
  date: string
  quote: OnlineQuote
}) {
  const row = tablePair(entry, date, quote)
  if (!row) return null
  return (
    <details className="precision" key={entry.symbol + date}>
      <summary>量额差异 · 试算整手和整元</summary>
      <div className="precision-panel">
        <Day row={row} />
        <Legend />
      </div>
    </details>
  )
}
