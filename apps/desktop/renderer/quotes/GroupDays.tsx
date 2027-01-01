import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { shanghaiStamp, type QuoteGroup } from '@stock/contracts'
import { groupDays, type GroupDay, type GroupCell, type DayState } from './groupDays'
import { dayChange } from './priceChange'
import { money, count } from './DayChart'
import './group-days.css'

type Props = {
  snapshot: QuoteGroup
  now: number
  name: (symbol: string) => string
  previous: boolean
  detached: boolean
}
const keys: DayState[] = ['up', 'flat', 'down', 'noBase', 'missing']
const labels: Record<DayState, string> = {
  up: '涨',
  flat: '平',
  down: '跌',
  missing: '缺记录',
  noBase: '缺前价',
}
const coverage = (d: GroupDay) => keys.map(k => labels[k] + ' ' + d.counts[k]).join('，')
const symbolText = (c: GroupCell) => {
  if (!c.bar) return '缺记录'
  return c.base === null ? '缺前价' : dayChange(c.bar.last, c.base)
}
function RecordLine({ cell, name }: { cell: GroupCell; name: string }) {
  const { bar, symbol, base } = cell
  return (
    <div className="gd-row" data-state={cell.state}>
      <div>
        <strong>{name}</strong>
        <small>{symbol}</small>
      </div>
      {bar ? (
        <>
          <div className="gd-value">
            <b>{money(bar.last)} 元</b>
            <small>{symbolText(cell)}</small>
          </div>
          <div className="gd-ohlc">
            <span>
              开 <b>{money(bar.open)}</b>
            </span>
            <span>
              高 <b>{money(bar.high)}</b>
            </span>
            <span>
              低 <b>{money(bar.low)}</b>
            </span>
            <span>
              前 <b>{base === null ? '—' : money(base)}</b>
            </span>
          </div>
          <div className="gd-lots">
            <span>{bar.lots === null ? '成交量待核' : count(bar.lots) + ' 手'}</span>
            <small>{bar.amount === null ? '成交额待核' : count(bar.amount) + ' 元'}</small>
          </div>
        </>
      ) : (
        <span className="gd-gap">这一天没有记录，不补价</span>
      )}
    </div>
  )
}

export default function GroupDays({ snapshot, now, name, previous, detached }: Props) {
  const checked = useMemo(() => {
    try {
      return groupDays(snapshot)
    } catch {
      return null
    }
  }, [snapshot])
  const [day, choose] = useState<number | null>(null)
  const cols = useRef<(HTMLButtonElement | null)[]>([])
  if (!checked) return <p className="basket-warning">合查版本、接收时间或价格不符，无法对照。</p>
  const { days, before, expected, common, comparable, outside, unknown, older } = checked
  const n = days.length
  const index = day === null || day >= n ? n - 1 : day
  const current = days[index]
  const lastFull = days.findLastIndex(d => !d.counts.missing && !d.counts.noBase)
  const newest = days.at(-1)?.date
  function jump(e: KeyboardEvent<HTMLButtonElement>) {
    const next =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? n - 1
          : e.key === 'ArrowLeft'
            ? Math.max(0, index - 1)
            : e.key === 'ArrowRight'
              ? Math.min(n - 1, index + 1)
              : null
    if (next !== null) {
      e.preventDefault()
      choose(next)
      cols.current[next]?.focus({ preventScroll: true })
    }
  }
  const stale = snapshot.rows.some(r => r.quote?.stale || r.quote?.degraded)
  const past = now - snapshot.receivedAt >= 300000
  return (
    <section className="gd" aria-label="多股逐日对照">
      <div className="gd-head">
        <strong>
          {previous ? '上次合查' : '本组合查'} · {snapshot.rows.length} 只
        </strong>
        <span>{shanghaiStamp(snapshot.receivedAt)} 接收</span>
      </div>
      <p>
        仅查看 {before} 前的历史记录。从最近有数据的一天往前看，最多 30 个计划开市日。切换日期不联网。
      </p>
      {(previous ||
        detached ||
        now < snapshot.checkedAt ||
        stale ||
        past ||
        (current && newest !== expected)) && (
        <p className="basket-warning">
          {previous && '仍是上一组结果。'}
          {detached && '部分个股已另查或移出，仍按合查时的记录对照。'}
          {now < snapshot.checkedAt && '本机时钟待核。'}
          {past && '接收已超过 5 分钟。'}
          {stale && '来源提示旧缓存或降级。'}
          {current &&
            newest !== expected &&
            (expected ? '最晚一列早于上一计划开市日 ' + expected + '。' : '请求日附近的日历待核。')}
        </p>
      )}
      {!current ? (
        <p className="gd-no-rows">还没有可对照的历史日期。请查看上面的原始记录。</p>
      ) : (
        <>
          <div className="gd-tools">
            <button
              type="button"
              aria-label="上一个计划开市日"
              disabled={index <= 0}
              onClick={() => choose(index - 1)}
            >
              <ChevronLeft size={16} aria-hidden />
            </button>
            <select
              aria-label="多股对照日期"
              value={index}
              onChange={e => choose(Number(e.target.value))}
            >
              {days.map((r, i) => (
                <option key={r.date} value={i}>
                  {r.date}
                </option>
              ))}
            </select>
            <button
              type="button"
              aria-label="下一个计划开市日"
              disabled={index === n - 1}
              onClick={() => choose(index + 1)}
            >
              <ChevronRight size={16} aria-hidden />
            </button>
            <button
              type="button"
              className="gd-latest"
              disabled={lastFull < 0 || index === lastFull}
              onClick={() => choose(lastFull)}
            >
              最近全组可比日
            </button>
          </div>
          <div className="gd-matrix">
            <div className="gd-ids" aria-hidden>
              {current.cells.map(c => (
                <span key={c.symbol}>{c.symbol}</span>
              ))}
            </div>
            <div className="gd-columns" role="group" aria-label="按列选日期，可按左右键或首尾键">
              {days.map((d, i) => (
                <button
                  type="button"
                  className="gd-column"
                  key={d.date}
                  ref={b => {
                    cols.current[i] = b
                  }}
                  tabIndex={index === i ? 0 : -1}
                  aria-pressed={index === i}
                  aria-label={d.date + '，' + coverage(d)}
                  title={d.date + '　' + coverage(d)}
                  onClick={() => choose(i)}
                  onKeyDown={jump}
                >
                  {d.cells.map(c => (
                    <span aria-hidden key={c.symbol} data-state={c.state} className="gd-swatch" />
                  ))}
                </button>
              ))}
            </div>
            <div aria-hidden className="gd-extents">
              <span>{days[0].date}</span>
              {n > 1 && <span>{days[n - 1].date}</span>}
            </div>
          </div>
          <div className="gd-date" role="status" aria-atomic>
            <time>{current.date}</time>
            <span className="gd-counts">
              {keys.map(k => (
                <span key={k}>
                  <i aria-hidden className="gd-swatch" data-state={k} />
                  {labels[k]} {current.counts[k]}
                </span>
              ))}
            </span>
          </div>
          <div className="gd-rows">
            {current.cells.map(c => (
              <RecordLine key={c.symbol} cell={c} name={name(c.symbol)} />
            ))}
          </div>
          <p>
            前价取{current.prior ? ' ' + current.prior + ' ' : '上一计划开市日（超出日历范围）'}
            的返回价。原价以元计，非官方涨跌幅。空缺不表示停牌。
          </p>
          <p className="gd-coverage">
            窗口 {n} 日 · 全组有价 {common} 日 · 含前价可比 {comparable} 日
          </p>
        </>
      )}
      {!!(outside || unknown || older) && (
        <p className="gd-excluded">
          未列入窗口的记录包括请求日及之后 {outside} 条、日历待核 {unknown} 条、更早 {older} 条。
        </p>
      )}
    </section>
  )
}
