import { useMemo, useState } from 'react'
import type { ArchivedMinute } from '@stock/contracts'
import { minuteLabels, minuteTime, type Point } from './minuteReview'
import { signed, spanUnits, units, yuan } from './minuteFormat'
import type { MinuteRange } from './minuteRange'
import './minute-range.css'

function Price({ bar }: { bar?: ArchivedMinute }) {
  return bar ? (
    <dd>
      <b>{yuan(bar.closeFen)} 元</b>
      <span>{minuteLabels[bar.quality]}</span>
    </dd>
  ) : (
    <dd>缺格，未补价</dd>
  )
}

export function MinuteInterval({
  range,
  points,
  cursor,
  target,
  lock,
  jump,
}: {
  range: MinuteRange
  points: readonly (Point | null)[]
  cursor: number
  target: number | null
  lock: (slot: number | null) => void
  jump: (slot: number) => void
}) {
  const { first, last, start, end, change, high, low, volume } = range
  const [expanded, setExpanded] = useState(false)
  const times = useMemo(
    () =>
      expanded &&
      points.map((point, i) => (
        <option key={i} value={i}>
          {minuteTime(i)}
          {point ? '' : ' · 缺格'}
        </option>
      )),
    [expanded, points],
  )
  const select = (slot: number | null) => {
    lock(slot)
    if (slot !== null) jump(slot)
  }
  const issues = [
    first === last ? '同一格' : null,
    range.lunch ? '跨午休' : null,
    range.missing ? '缺 ' + range.missing + ' 格' : null,
    range.drops ? '累计回退 ' + range.drops + ' 次' : null,
  ].filter(Boolean)
  const extreme = (label: string, item: MinuteRange['high']) => (
    <div>
      <dt>
        {label}
        {item && (
          <button
            className="link"
            type="button"
            aria-label={'定位' + label + ' ' + minuteTime(item.bar.slot)}
            onClick={() => {
              // Looking back at an extreme must not change the interval we just measured.
              lock(target ?? cursor)
              jump(item.bar.slot)
            }}
          >
            {minuteTime(item.bar.slot)}
          </button>
        )}
      </dt>
      {item ? <Price bar={item.bar} /> : <dd>无可见收盘</dd>}
      {item && item.ties > 1 && <dd>并列 {item.ties} 格，显示最早一格</dd>}
    </div>
  )
  return (
    <details className="minute-interval" onToggle={e => setExpanded(e.currentTarget.open)}>
      <summary>
        <b>区间核对</b>
        <span>
          {minuteTime(first)} 至 {minuteTime(last)}
        </span>
        <strong>{change === null ? '价差不可算' : '末减首 ' + signed(change) + ' 元'}</strong>
        <span>
          {range.reversed && '倒选 · '}
          {target === null ? '终点随光标' : '终点已固定'}
        </span>
      </summary>
      {expanded && (
        <section aria-label="任意两点区间核对">
          <div className="minute-interval-tools">
            <label>
              终点
              <select
                aria-label="区间终点分钟"
                value={target ?? ''}
                onChange={event => select(event.target.value === '' ? null : Number(event.target.value))}
              >
                <option value="">随光标 · {minuteTime(cursor)}</option>
                {times}
              </select>
            </label>
            <button
              type="button"
              className="button"
              onClick={() => lock(target === null ? cursor : null)}
            >
              {target === null ? '固定终点' : '跟随光标'}
            </button>
            {target !== null && (
              <button className="link" type="button" onClick={() => jump(target)}>
                回到终点
              </button>
            )}
          </div>
          <p className="minute-interval-extent">
            {range.reversed && '倒序选取，按时间先后核对。'}
            钟表相隔 {range.elapsed} 分钟 · 可见收盘 {range.visible} / {last - first + 1} 格
          </p>
          <dl className="minute-interval-prices">
            <div>
              <dt>
                首格 <span>{minuteTime(first)}</span>
              </dt>
              <Price bar={start} />
            </div>
            <div>
              <dt>
                末格 <span>{minuteTime(last)}</span>
              </dt>
              <Price bar={end} />
            </div>
            {extreme('最高收盘', high)}
            {extreme('最低收盘', low)}
          </dl>
          <div className="minute-interval-volume">
            {volume ? (
              <>
                <span>区间量额</span>
                <b>{units(volume.shares)} 股</b>
                <b>{spanUnits(volume.amountFen)} 元</b>
              </>
            ) : (
              <b className="minute-interval-gap">{[...issues, '区间量额未算'].join(' · ')}</b>
            )}
            <span>
              {range.expected
                ? '相邻增量 ' + range.valid + ' / ' + range.expected + ' 段'
                : '无相邻分钟'}
            </span>
          </div>
          <p className="minute-note">
            {range.lunch && '11:29 与 13:00 分属两个时段，不跨午休计算量额。'}
            点极值时刻可固定区间并定位。只看可见格的收盘，采样不能还原盘口或实际成交。
          </p>
        </section>
      )}
    </details>
  )
}
