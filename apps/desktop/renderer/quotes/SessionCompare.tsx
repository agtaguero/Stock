import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { shanghaiStamp, indices, type DailyHistory, type OnlineQuote } from '@stock/contracts'
import { Segmented } from '@stock/ui'
import { count, money } from './DayChart'
import {
  cacheNote,
  percent,
  ranges,
  sameDates,
  traces,
  type Point,
  type Range,
  type SessionDay,
  type Side,
} from './session'
import './session.css'

function Line({
  days,
  side,
  x,
  y,
}: {
  days: SessionDay[]
  side: Side
  x: (n: number) => number
  y: (bp: bigint) => number
}) {
  return (
    <g className={'session-line ' + side}>
      {traces(days, side).map(section => (
        <polyline
          key={section[0]!.index}
          points={section.map(p => x(p.index) + ',' + y(p.value.bp)).join(' ')}
          vectorEffect="non-scaling-stroke"
          fill="none"
        />
      ))}
      {days.map((d, i) => {
        const point = d[side]
        if (!point || (days.length > 60 && days[i - 1]?.[side] && days[i + 1]?.[side])) return null
        return side === 'left' ? (
          <circle key={d.date} cx={x(i)} cy={y(point.bp)} r={3.35} />
        ) : (
          <rect key={d.date} x={x(i) - 2.8} y={y(point.bp) - 2.8} width={5.6} height={5.6} />
        )
      })}
    </g>
  )
}
type Series = OnlineQuote | DailyHistory
export function closing(q: Series, value: number) {
  return 'kind' in q && q.kind === 'index' ? value.toFixed(3) + ' 点' : money(value) + ' 元'
}
function reading(q: Series, p: Point | null) {
  return p === null ? '缺行' : closing(q, p.close) + '，' + percent(p.bp)
}
function Readout({ q, data, side }: { q: Series; data: Point | null; side: Side }) {
  return (
    <div className={'session-readout ' + side}>
      <span>{'kind' in q && q.kind === 'index' ? indices[q.symbol] : q.symbol}</span>
      {data ? (
        <>
          <strong>{percent(data.bp)}</strong>
          <small>
            收盘 {closing(q, data.close)}
            {'evidence' in q && ' · ' + (data.lots === null ? '量待核' : count(data.lots) + ' 手')}
          </small>
        </>
      ) : (
        <strong>当日缺行</strong>
      )}
    </div>
  )
}
const short = (date: string) => date.slice(5).replace('-', '/')
export function Graph({ a, b, days }: { a: Series; b?: Series; days: SessionDay[] }) {
  const max = days.length - 1
  const [indexNow, move] = useState(max)
  const position = Math.min(indexNow, max)
  const cursor = days[position]!
  const x = (index: number) => 6 + (788 * index) / max
  const limit = days
    .flatMap(d => [d.left?.bp ?? 0n, d.right?.bp ?? 0n])
    .reduce((max, v) => (v > max ? v : -v > max ? -v : max), 1n)
  const extent = Number(limit)
  const y = (bp: bigint) => 100 - (91 * Number(bp)) / extent
  const selected = (index: number) => move(Math.max(0, Math.min(max, index)))
  const locate = (element: SVGSVGElement, pixel: number) => {
    const rect = element.getBoundingClientRect()
    if (rect.width) selected(Math.round(((((pixel - rect.left) * 800) / rect.width - 6) * max) / 788))
  }
  const description =
    cursor.date +
    '，' +
    a.symbol +
    ' ' +
    reading(a, cursor.left) +
    (b ? '，' + b.symbol + ' ' + reading(b, cursor.right) : '')
  return (
    <figure
      className={'session-chart' + (b ? '' : ' solo')}
      aria-label={'kind' in a ? '历史收盘变化' : '不复权收盘价格变化'}
    >
      <figcaption>
        <Readout q={a} data={cursor.left} side="left" />
        {b && <Readout q={b} data={cursor.right} side="right" />}
      </figcaption>
      <div className="session-pane">
        <div className="session-axis" aria-hidden="true">
          <span>{percent(limit)}</span>
          <span>0%</span>
          <span>{percent(-limit)}</span>
        </div>
        <svg
          viewBox="0 0 800 200"
          preserveAspectRatio="none"
          aria-hidden="true"
          onPointerMove={e => {
            if (e.pointerType !== 'touch' || e.buttons) locate(e.currentTarget, e.clientX)
          }}
          onPointerDown={e => {
            if (e.button === 0) locate(e.currentTarget, e.clientX)
          }}
        >
          {days.map((day, i) =>
            day.left && (!b || day.right) ? null : (
              <rect
                key={day.date}
                className="session-missing"
                x={x(i) - 394 / max}
                width={788 / max}
                height="200"
              />
            ),
          )}
          <line
            className="session-zero"
            x1="0"
            x2="800"
            y1="100"
            y2="100"
            vectorEffect="non-scaling-stroke"
          />
          <line
            className="session-guide"
            x1={x(position)}
            x2={x(position)}
            y1="0"
            y2="200"
            vectorEffect="non-scaling-stroke"
          />
          <Line days={days} side="left" x={x} y={y} />
          {b && <Line days={days} side="right" x={x} y={y} />}
          {days.length > 60 && cursor.left && (
            <circle className="session-cursor-left" cx={x(position)} cy={y(cursor.left.bp)} r="4.2" />
          )}
          {days.length > 60 && cursor.right && (
            <rect
              className="session-cursor-right"
              x={x(position) - 3.5}
              y={y(cursor.right.bp) - 3.5}
              width="7"
              height="7"
            />
          )}
        </svg>
      </div>
      <div className="session-slider">
        <button
          type="button"
          className="icon-button"
          aria-label="前一开市日"
          disabled={position === 0}
          onClick={() => selected(position - 1)}
        >
          <ChevronLeft size={16} aria-hidden />
        </button>
        <input
          type="range"
          min={0}
          max={max}
          value={position}
          onChange={e => selected(e.currentTarget.valueAsNumber)}
          aria-label="同日对比日期"
          aria-valuetext={description}
        />
        <button
          type="button"
          className="icon-button"
          aria-label="后一开市日"
          disabled={position === max}
          onClick={() => selected(position + 1)}
        >
          <ChevronRight size={16} aria-hidden />
        </button>
      </div>
      <div className="session-dates">
        <span>{short(days[0]!.date)} 起</span>
        <strong>{cursor.date}</strong>
        <span>至 {short(days[max]!.date)}</span>
      </div>
    </figure>
  )
}

function Pair({ a, b, now }: { a: OnlineQuote; b: OnlineQuote; now: number }) {
  const [range, choose] = useState<Range>('all')
  const result = useMemo(() => sameDates(a, b, range), [a, b, range])
  const { days, matched, available, leftOnly, rightOnly } = result
  const badClock = now < Math.max(a.evidence.checkedAt, b.evidence.checkedAt)
  return (
    <>
      <div className="session-coverage">
        <span>
          共同 {available} 日 · 仅 {a.symbol} 有 {leftOnly} 日 · 仅 {b.symbol} 有 {rightOnly} 日
        </span>
        {available >= 2 && (
          <Segmented label="对比区间" options={ranges} value={range} onChange={choose} />
        )}
      </div>
      {badClock ? (
        <p role="alert">本机时间早于行情校验时间，暂停对比。</p>
      ) : days.length < 2 ? (
        <p role="status">至少需要两个共同的已核对历史交易日，暂不能画出区间变化。</p>
      ) : (
        <>
          <Graph key={range} days={days} a={a} b={b} />
          <p className="online-note">
            以 {days[0]!.date} 各自收盘为起点。所选区间 {days.length} 个开市日中有 {matched} 个共同日。
            {days.length !== matched && '阴影标记缺行，缺失一侧断开，不补价。'}用左右键逐日查看。
          </p>
        </>
      )}
      <div className="session-evidence">
        {[a, b].map(q => (
          <div key={q.symbol}>
            <b>{q.symbol}</b>　{shanghaiStamp(q.receivedAt)} 接收 {cacheNote(q, now)}
          </div>
        ))}
      </div>
      <p className="online-note">
        按较早请求日，只比 {result.before} 前的日线。排除当天及之后 {result.excluded} 条，未核实日历{' '}
        {result.calendarUnknown} 条。接收时刻为北京时间。
      </p>
      <p className="online-note">
        原价未复权，除权除息会影响区间变化。两份报价都没有成交时刻。不能据此比较盘中延迟或计算投资收益。
      </p>
    </>
  )
}

export default function SessionCompare({
  quote,
  replies,
  now,
  findAnother,
}: {
  quote: OnlineQuote
  replies: OnlineQuote[]
  now: number
  findAnother: () => void
}) {
  const others = replies.filter(q => q.symbol !== quote.symbol)
  const [chosen, select] = useState(others[0]?.symbol)
  const other = others.find(q => q.symbol === chosen) ?? others[0]
  return (
    <section className="session-compare" aria-label="本次查询同日对比">
      <div className="session-header">
        <strong>对照历史收盘变化</strong>
        {other && (
          <label>
            与
            <select
              aria-label="另一只已查询股票"
              value={other.symbol}
              onChange={e => select(e.target.value)}
            >
              {others.map(q => (
                <option key={q.symbol}>{q.symbol}</option>
              ))}
            </select>{' '}
            对比
          </label>
        )}
        <button type="button" className="link" onClick={findAnother}>
          输入另一只代码
        </button>
      </div>
      {other ? (
        <Pair key={other.symbol} a={quote} b={other} now={now} />
      ) : (
        <p className="online-note">
          请在本面板手动查询另一只股票，再选「同日对比」。只用本次已查过的日线，对比时不发请求。关窗后清除报价。
        </p>
      )}
    </section>
  )
}
