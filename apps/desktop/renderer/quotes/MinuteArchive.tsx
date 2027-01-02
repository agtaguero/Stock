import { useMemo, useRef, useState, type PointerEvent } from 'react'
import {
  closedMinuteDate,
  shanghaiStamp,
  type MinuteArchive,
  type OnlineQuote,
  type MinuteQuality,
} from '@stock/contracts'
import { minuteLabels, minuteTime, reviewMinutes, type MinuteReview } from './minuteReview'
import { minuteOffsets, outcome } from './minuteOffsets'
import { signed, spanUnits, units, yuan } from './minuteFormat'
import { minuteRange } from './minuteRange'
import { MinuteInterval } from './MinuteInterval'
import './minute-archive.css'

export type MinuteState = { date?: string; archive?: MinuteArchive; error?: string }
export type MinuteOptions = MinuteState & {
  blocked: boolean
  pending: boolean
  choose: (date: string) => void
  load: (date: string) => void
}

const xPos = (slot: number) => 6 + 3 * (slot + (slot >= 120 ? 8 : 0))
function yPos(view: MinuteReview, n: number) {
  const range = view.high - view.low
  return range ? 14 + (108 * (view.high - n)) / range : 68
}
function paths(view: MinuteReview) {
  let line = '',
    volume = '',
    dots = '',
    absent = ''
  const { points, top } = view
  for (let i = 0; i < points.length; i++) {
    const p = points[i]
    const x = xPos(i)
    if (!p) {
      absent += 'M' + x + ' 132v5'
      continue
    }
    const y = yPos(view, p.bar.closeFen)
    line += (!points[i - 1] || i === 120 ? 'M' : 'L') + x + ' ' + y
    if ((!points[i - 1] || i === 120) && (!points[i + 1] || i === 119))
      dots += 'M' + x + ' ' + y + 'h0.1'
    if (p.delta?.shares && top) volume += 'M' + x + ' 187v-' + (44 * p.delta.shares) / top
  }
  return { line, volume, dots, absent }
}

function Offsets({
  view,
  from,
  slot,
  jump,
  unpin,
}: {
  view: MinuteReview
  from: number
  slot: number
  jump: (slot: number) => void
  unpin: () => void
}) {
  const source = view.points[from]?.bar
  const rows = useMemo(() => minuteOffsets(view.points, from), [from, view])
  const label = minuteTime(from)
  return (
    <section className="minute-offsets" aria-label="晚看几分钟">
      <div className="minute-mark">
        <span>
          起点 <b>{label}</b>
          {' · '}
          {source
            ? minuteLabels[source.quality] + ' · ' + yuan(source.closeFen) + ' 元'
            : '缺行，未补价'}
        </span>
        <button type="button" className="link" onClick={() => jump(from)}>
          回到起点
        </button>
        <button type="button" className="link" onClick={unpin}>
          清除起点
        </button>
      </div>
      <p>按北京时间看两格收盘相差多少。价差为终点减起点，单位为元。点时刻移动到图上。</p>
      <div className="minute-offset-grid">
        {rows.map(row => {
          const end = row.end
          const value = row.volume
          const target = row.slot
          return (
            <div
              key={row.wait}
              className="minute-offset"
              data-wait={row.wait}
              data-state={row.state}
              data-current={target === slot}
            >
              <div className="minute-offset-head">
                <span>{row.wait} 分钟后</span>
                <button
                  type="button"
                  disabled={target === null}
                  className="link"
                  onClick={() => {
                    if (target !== null) jump(target)
                  }}
                  aria-label={'查看 ' + row.label + ' 的分钟'}
                  aria-pressed={target === slot}
                >
                  {row.label}
                </button>
              </div>
              <div className="minute-offset-price">
                <b>{signed(row.change)}</b>
                <span>
                  {end ? minuteLabels[end.quality] + ' · ' + yuan(end.closeFen) : outcome[row.state]}
                </span>
              </div>
              {end && !source && <div>起点缺行</div>}
              {value ? (
                <div className="minute-offset-volume">
                  <span>{units(value.shares)} 股</span>
                  <span>{spanUnits(value.amountFen)} 元</span>
                </div>
              ) : (
                <div className="minute-offset-empty">
                  {row.gaps ? '中间缺 ' + row.gaps + ' 格 · ' : ''}
                  {row.drops ? '累计回退 ' + row.drops + ' 次 · ' : ''}区间量额未算
                </div>
              )}
            </div>
          )
        })}
      </div>
      <p className="minute-note">
        只用已查分时，不联网。区间量额只在记录连续且累计值未回退时相减。分钟采样不能还原提醒、盘口或实际成交。
      </p>
    </section>
  )
}

function Plot({ view }: { view: MinuteReview }) {
  const [slot, setSlot] = useState(240)
  const marker = useRef<HTMLButtonElement>(null)
  const [anchor, setAnchor] = useState<number | null>(null)
  const [target, setTarget] = useState<number | null>(null)
  const pin = (value: number | null) => {
    setAnchor(value)
    setTarget(null)
  }
  const end = target ?? slot
  const interval = useMemo(
    () => (anchor === null ? null : minuteRange(view.points, anchor, end)),
    [view, anchor, end],
  )
  const p = view.points[slot]
  const chart = useMemo(() => paths(view), [view])
  const x = xPos(slot)
  const active = p?.bar
  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const raw = ((e.clientX - box.left) * 756) / box.width
    const position = (raw - 6) / 3
    setSlot(
      Math.max(
        0,
        Math.min(
          240,
          position <= 123.5
            ? Math.min(Math.round(position), 119)
            : Math.max(Math.round(position) - 8, 120),
        ),
      ),
    )
  }
  const move = (by: number) => setSlot(old => Math.max(0, Math.min(old + by, 240)))
  const range = active?.spread
  const current = minuteTime(slot)
  return (
    <section className="minute-chart" aria-label="分钟收盘与相邻成交量">
      <div className="minute-read" aria-live="polite" aria-atomic="true">
        <strong>{current}</strong>
        {active ? (
          <>
            <span>
              收 <b>{yuan(active.closeFen)}</b>
            </span>
            <span>{minuteLabels[active.quality]}</span>
            <span>开 {yuan(range?.openFen)}</span>
            <span>高 {yuan(range?.highFen)}</span>
            <span>低 {yuan(range?.lowFen)}</span>
          </>
        ) : (
          <span>缺少这个分钟，未补价</span>
        )}
      </div>
      <div className="minute-range">
        <span>
          分钟价格范围 {yuan(view.low)} – {yuan(view.high)} 元
        </span>
        <span>最大增量 {units(view.top)} 股</span>
      </div>
      <svg
        viewBox="0 0 756 192"
        preserveAspectRatio="none"
        role="img"
        aria-label="上方为分时收盘折线，下方为相邻分钟股数，午休和缺行断开"
        onPointerMove={pick}
        onPointerDown={pick}
      >
        {interval && interval.first !== interval.last && (
          <g fill="var(--focus)" opacity="0.09" aria-hidden="true">
            {[
              [0, 119],
              [120, 240],
            ].map(([lo, hi]) => {
              const left = Math.max(interval.first, lo)
              const right = Math.min(interval.last, hi)
              return (
                left <= right && (
                  <rect
                    key={lo}
                    data-minute-band={lo}
                    x={xPos(left) - 1.5}
                    y={4}
                    width={xPos(right) - xPos(left) + 3}
                    height={186}
                  />
                )
              )
            })}
          </g>
        )}
        <g stroke="var(--line)" strokeWidth="1">
          <path d="M6 14H750M6 68H750M6 122H750M6 188H750" strokeDasharray="5 3" />
          <path d="M376.5 4V190" />
        </g>
        <path d={chart.volume} stroke="var(--focus)" strokeWidth="2" opacity={0.63} />
        <path d={chart.absent} stroke="var(--alert)" strokeWidth="2" />
        <path
          d={chart.line}
          fill="none"
          stroke="var(--focus)"
          strokeWidth="2.2"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
        <path d={chart.dots} stroke="var(--focus)" strokeWidth={4} strokeLinecap="round" />
        {anchor !== null && anchor !== slot && (
          <path
            d={'M' + xPos(anchor) + ' 4V190'}
            stroke="var(--focus)"
            strokeWidth="2.1"
            strokeDasharray="2 1.6"
            data-minute-anchor={anchor}
          />
        )}
        {target !== null && target !== slot && target !== anchor && (
          <path
            d={'M' + xPos(target) + ' 4V190'}
            stroke="var(--focus)"
            strokeWidth="2.1"
            data-minute-target={target}
          />
        )}
        <path d={'M' + x + ' 4V190'} stroke="currentColor" strokeDasharray="4 3" />
        {active && (
          <circle
            vectorEffect="non-scaling-stroke"
            cx={x}
            cy={yPos(view, active.closeFen)}
            r={4.6}
            fill="var(--raised)"
            stroke="var(--focus)"
            strokeWidth="2"
          />
        )}
      </svg>
      <div className="minute-axis">
        <span>09:30</span>
        <span>11:29　休　13:00</span>
        <span>15:00</span>
      </div>
      <input
        type="range"
        aria-label="查看分钟"
        aria-valuetext={
          current +
          (active ? ' 收 ' + yuan(active.closeFen) + ' 元' : ' 缺行') +
          (interval && target === null
            ? interval.change === null
              ? '，区间价差不可算'
              : '，区间末减首 ' + signed(interval.change) + ' 元'
            : '')
        }
        min={0}
        max={240}
        value={slot}
        onChange={e => setSlot(Number(e.target.value))}
      />
      <div className="minute-keys">
        <button className="button" type="button" disabled={slot === 0} onClick={() => move(-1)}>
          前一格
        </button>
        <button className="link" type="button" onClick={() => setSlot(0)}>
          开盘
        </button>
        <button className="link" type="button" onClick={() => setSlot(120)}>
          午后
        </button>
        <button className="link" type="button" onClick={() => setSlot(240)}>
          收盘
        </button>
        <button className="button" type="button" disabled={slot === 240} onClick={() => move(1)}>
          后一格
        </button>
      </div>
      <div className="minute-mark">
        <button ref={marker} type="button" className="button" onClick={() => pin(slot)}>
          {anchor === null ? '固定起点' : '改用当前分钟'}
        </button>
        <span>
          {anchor === null
            ? '核对任意区间或晚看 1、5、15、30 分钟'
            : '当前 ' + current + ' · 起点 ' + minuteTime(anchor)}
        </span>
      </div>
      {interval && (
        <MinuteInterval
          range={interval}
          points={view.points}
          cursor={slot}
          target={target}
          lock={setTarget}
          jump={setSlot}
        />
      )}
      <dl className="minute-totals">
        <div>
          <dt>当日累计</dt>
          <dd>{units(active?.shares)} 股</dd>
          <dd>{yuan(active?.amountFen)} 元</dd>
        </div>
        <div>
          <dt>较前一分钟{!p ? ' · 缺行' : p.reason ? ' · ' + p.reason : ''}</dt>
          <dd>{units(p?.delta?.shares)} 股</dd>
          <dd>{yuan(p?.delta?.amountFen)} 元</dd>
        </div>
      </dl>
      {anchor !== null && (
        <Offsets
          view={view}
          from={anchor}
          slot={slot}
          jump={setSlot}
          unpin={() => {
            pin(null)
            marker.current?.focus()
          }}
        />
      )}
      <p className="minute-note">
        移动指针或用滑块的左右键逐格查看。午休、缺口和累计倒退处不算增量。短竖线标出缺行，横轴按来源的分钟标签排列。
      </p>
    </section>
  )
}

function Review({ quote, archive }: { quote: OnlineQuote; archive: MinuteArchive }) {
  const view = useMemo(() => reviewMinutes(quote, archive), [quote, archive])
  if (!view) return <p role="alert">代码、日期或接收时刻不一致，请清除后重查。</p>
  const { rows, quality, reasons } = view
  const diffs = rows.filter(([, a, b]) => a !== null && b !== null && a !== b).map(([name]) => name)
  const absent = rows.filter(([, a, b]) => a == null || b == null).length
  const qualityNames = (Object.keys(quality) as MinuteQuality[])
    .filter(k => quality[k])
    .map(k => minuteLabels[k] + ' ' + quality[k])
    .join(' · ')
  return (
    <>
      <div className="minute-result" role="status">
        <strong>
          {archive.date}　{archive.bars.length} / 241 格
        </strong>
        <span>{qualityNames}</span>
        <span>
          缺 {view.missing} · 累计回退 {view.falls}
        </span>
        <p>
          {archive.identity === 'request-only' ? '分钟源未回显代码，仅按请求关联。' : '分钟源回显代码。'}
          {quote.evidence.identity === 'request-only' ? '日线也未回显代码。' : ''}
          {reasons.length === 0 ? '同日收盘与股数相同，分钟价在日线内。这些条件不能证明代码身份。' : ''}
        </p>
      </div>
      {reasons.length > 0 && (
        <p className="minute-problem" role="alert">
          {reasons.join('、')}，不绘制分时图。
        </p>
      )}
      <details className="minute-check" open={reasons.length > 0}>
        <summary>
          逐项对照日线　{diffs.length ? '不同 · ' + diffs.join('、') : '未见差异'}
          {absent > 0 ? ' · 缺 ' + absent + ' 项' : ''}
        </summary>
        <table>
          <thead>
            <tr>
              <th scope="col">项目</th>
              <th scope="col">分钟汇总</th>
              <th scope="col">原价日线</th>
              <th scope="col">差额</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([name, a, b]) => {
              const fmt = name === '股数' ? units : yuan
              const d = a === null || b === null ? null : a - b
              return (
                <tr key={name} data-state={d === null ? 'missing' : d === 0 ? 'same' : 'different'}>
                  <th scope="row">{name}</th>
                  <td>{fmt(a)}</td>
                  <td>{fmt(b)}</td>
                  <td>
                    {d !== null && d > 0 ? '+' : ''}
                    {fmt(d)}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <p className="minute-note">
          差额为分钟汇总减 A股数据日线，单位元或股。开、收用 09:30 首开和 15:00
          末收，极值只看可见的记录。{view.spreads} 格含开高低，缺项只用该格收盘参加极值比较。
          {view.extraPrecision ? '日线金额精度超出分，跳过该项。' : ''}
          采样可能错过日内高低，量额差异原因未核。
        </p>
      </details>
      {!reasons.length && <Plot view={view} />}
      <p className="minute-note">
        归档标记 {archive.updatedLabel}（源未标时区） · 本机接收 {shanghaiStamp(archive.receivedAt)}
        （北京时间）。可算增量 {view.deltas} 格。个股交易状态未知。
      </p>
    </>
  )
}

export default function MinutePanel({
  quote,
  options,
  now,
}: {
  quote: OnlineQuote
  options: MinuteOptions
  now: number
}) {
  const dates = quote.bars.filter(b => closedMinuteDate(b.date, now)).map(b => b.date)
  const { archive, pending, blocked, date = dates[0], error, load, choose } = options
  return (
    <section className="minute-archive" aria-label="盘后分时">
      <div className="minute-heading">
        <h3>一天的分时</h3>
        {(archive || error) && (
          <button type="button" className="link" disabled={pending} onClick={() => choose(date)}>
            清除分时
          </button>
        )}
      </div>
      <p>
        数据来自赢麻了开放平台。仅供个人研究。手动发送 {quote.symbol} 和所选日期到
        api.winmale.com，共享匿名额度。分钟采样不能代替实时或逐笔成交。
      </p>
      {dates.length > 0 ? (
        <div className="minute-actions">
          <label>
            分时交易日
            <select value={date} disabled={pending} onChange={e => choose(e.target.value)}>
              {dates.map(d => (
                <option key={d}>{d}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="button primary"
            disabled={blocked || !dates.includes(date)}
            onClick={() => load(date)}
          >
            {pending ? '正在查询分时…' : archive ? '重新查询分时' : '查询盘后分时'}
          </button>
        </div>
      ) : (
        <p role="status">这份日线没有最近 120 天内已过去的交易日。</p>
      )}
      {error && (
        <p className="minute-problem" role="alert">
          {error}
        </p>
      )}
      {archive && archive.date === date && (
        <Review key={archive.checkedAt} archive={archive} quote={quote} />
      )}
      {!archive && (
        <p className="minute-note">
          只列出本次日线中已过去的日期。无档、来源限制或核对不符时不补图。关闭后清除，不保存或转发行情。
        </p>
      )}
    </section>
  )
}
