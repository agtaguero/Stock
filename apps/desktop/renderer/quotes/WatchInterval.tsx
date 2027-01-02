import { memo, useMemo, useState } from 'react'
import { shanghaiStamp, type QuoteGroup } from '@stock/contracts'
import { pageDays, type Strip } from './groupDays'
import { interval, latestCommon, type Window } from './watchDays'
import { dayChange } from './priceChange'
import { money } from './DayChart'

const tiers = {
  'market-and-code': '已核市场和代码',
  'code-only': '仅回显代码',
  'request-only': '仅按请求关联',
}

function price(value: number | null) {
  return value === null ? '缺价' : money(value) + ' 元'
}
function difference(start: number | null, last: number | null) {
  if (start === null) return last === null ? '两端缺价' : '起点缺价'
  return last === null ? '终点缺价' : dayChange(last, start)
}

type Row = ReturnType<typeof interval>['rows'][number]

function Plot({ row, peak, cursor }: { row: Row; peak: number; cursor: number }) {
  // The cursor and the zero line are independent of the availability of a price.
  const step = 300 / row.points.length
  return (
    <svg className="wi-plot" viewBox="0 0 300 50" preserveAspectRatio="none" aria-hidden>
      <rect className="wi-band" x={cursor * step} y="0" width={step} height="50" />
      <line x1="0" y1="25" x2="300" y2="25" className="wi-zero" vectorEffect="non-scaling-stroke" />
      {row.points.map((move, i) => {
        const x = (i + 0.5) * step
        if (move === null)
          return (
            <path
              key={i}
              d={`M${x - 2.5} 22.5l5 5m0 -5l-5 5`}
              className="wi-miss"
              vectorEffect="non-scaling-stroke"
            />
          )
        const width = Math.min(16, step * 0.68)
        const h = move === 0 ? 0 : (move / peak) * 22
        return (
          <rect
            key={i}
            x={x - width / 2}
            width={width}
            y={h === 0 ? 24 : 25 - Math.max(0, h)}
            height={h === 0 ? 2 : Math.abs(h)}
            className={move > 0 ? 'wi-up' : move < 0 ? 'wi-down' : 'wi-flat'}
          />
        )
      })}
    </svg>
  )
}

function Compare({ page, strip }: { page: QuoteGroup; strip: Strip }) {
  const n = strip.days.length
  const common = useMemo(() => latestCommon(strip), [strip])
  const [range, setRange] = useState<Window>({ start: Math.max(0, n - 5), end: n - 1 })
  const [cursor, inspect] = useState(n - 1)
  function select(next: Window) {
    setRange(next)
    inspect(next.end)
  }
  const view = useMemo(() => interval(strip, range), [strip, range])
  const index = cursor - range.start
  const date = view.days[index].date
  const all = view.rows.length
  const missing = view.days[index].counts.missing
  return (
    <>
      <div className="wi-range">
        <label>
          起点
          <select
            aria-label="区间起点"
            value={range.start}
            onChange={e => select({ ...range, start: Number(e.target.value) })}
          >
            {strip.days.slice(0, range.end).map((d, i) => (
              <option key={d.date} value={i}>
                {d.date}
              </option>
            ))}
          </select>
        </label>
        <label>
          终点
          <select
            aria-label="区间终点"
            value={range.end}
            onChange={e => select({ ...range, end: Number(e.target.value) })}
          >
            {strip.days.map(
              (d, i) =>
                i > range.start && (
                  <option key={d.date} value={i}>
                    {d.date}
                  </option>
                ),
            )}
          </select>
        </label>
      </div>
      <div className="wi-quick" role="group" aria-label="快捷区间">
        {[5, 10, n]
          .filter((length, i) => i === 2 || length < n)
          .map(length => (
            <button
              key={length}
              type="button"
              aria-pressed={range.start === n - length && range.end === n - 1}
              onClick={() => select({ start: n - length, end: n - 1 })}
            >
              {length === n ? '全部 ' + n + ' 日' : '末 ' + length + ' 日'}
            </button>
          ))}
        <button type="button" disabled={!common} onClick={() => common && select(common)}>
          最近两个齐全日
        </button>
      </div>
      {!common && <p>全页齐全的日期不足两个，仍可逐只核对。</p>}
      <p className="wi-stats" role="status">
        <b>
          两端可比 {view.paired} / {all} 只
        </b>
        <span>
          含首尾 {view.days.length} 个计划开市日，整页齐全 {view.common} 日
        </span>
      </p>
      <label className="wi-cursor">
        <span>
          对照日 <b>{date}</b> · {missing ? '缺 ' + missing + ' 只' : '本页齐全'}
        </span>
        <input
          type="range"
          aria-label="区间对照日"
          min={range.start}
          max={range.end}
          value={cursor}
          aria-valuetext={date + (missing ? '，缺 ' + missing + ' 只' : '，本页齐全')}
          onChange={e => inspect(Number(e.target.value))}
        />
      </label>
      <div className="wi-list">
        {view.rows.map((row, i) => {
          const quote = page.rows[i].quote
          const here = row.prices[index]
          return (
            <div className="wi-row" role="group" key={row.symbol} aria-label={row.symbol + ' 区间'}>
              <div className="wi-code">
                <b>{row.symbol}</b>
                <span>{quote ? tiers[quote.evidence.identity] : '本次未返回'}</span>
                {quote?.stale && <span className="wi-warn">源端旧缓存</span>}
                {quote?.degraded && <span className="wi-warn">行情源已降级</span>}
                <span>{row.gap ? '区间缺 ' + row.gap + ' 日' : '区间齐全'}</span>
              </div>
              <div className="wi-trend">
                {row.first !== null ? (
                  <Plot row={row} peak={view.peak} cursor={index} />
                ) : (
                  <span>缺起价，未绘制</span>
                )}
                <span>
                  对照日 {price(here)}
                  {here !== null && row.first !== null && ' · 较起点 ' + dayChange(here, row.first)}
                </span>
              </div>
              <div className="wi-result">
                <b className="wi-change">{difference(row.first, row.last)}</b>
                <span>起 {price(row.first)}</span>
                <span>止 {price(row.last)}</span>
              </div>
            </div>
          )
        })}
      </div>
      <p>
        横向一格一天，浅色带跟随对照日。柱高按相对起价的变化共用同一比例。上为涨，下为跌，短横为持平，叉号为缺价。用方向键可逐日核对。
      </p>
      <p>
        仅比较两个日期的未复权返回价。中间缺项照列，不补价。除权除息、停牌和最后成交时刻待核，不能据此计算持有收益。
      </p>
    </>
  )
}

export default memo(function WatchInterval({ page }: { page: QuoteGroup }) {
  const strip = useMemo(() => {
    try {
      return pageDays(page)
    } catch {
      return null
    }
  }, [page])
  if (!strip) return <p className="wi-warn">本页记录无法对齐，请重新核对本次查询。</p>
  const newest = strip.days.at(-1)?.date
  const crossed = shanghaiStamp(page.checkedAt).slice(0, 10) !== strip.before
  return (
    <>
      <p>
        发起于 {shanghaiStamp(page.requestedAt)}（北京）{crossed && ' · 查询跨日'}
        。仅用这次查询的数据，最多列出发起日前的 30 个计划开市日。
      </p>
      {strip.expected && newest !== strip.expected && (
        <p className="wi-warn">查询前一个计划开市日为 {strip.expected}，本页缺少该日记录。</p>
      )}
      {!strip.expected && <p>发起前一个计划开市日待核。</p>}
      {strip.days.length < 2 ? (
        <p>本页可列日期不足两个，暂不能比较区间。</p>
      ) : (
        <Compare page={page} strip={strip} />
      )}
      <p>
        未纳入的记录　发起当日及以后 {strip.outside} 条 · 未确认开市 {strip.unknown} 条 · 窗口以外{' '}
        {strip.older} 条。仅供个人查看，不会再次联网。
      </p>
    </>
  )
})
