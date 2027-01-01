import { memo, useId, useMemo, useState } from 'react'
import type { LongHistory } from '@stock/contracts'
import {
  compareCash,
  inspectRatios,
  originals,
  shown,
  type Boundary,
  type CashClass,
  type Comparable,
  type Divisor,
} from './ratioBreaks'
import PairPrices, { type PairAccess } from './PairPrices'
import './ratio-review.css'

const names = {
  gap: '日线缺行',
  mixed: '日内比例待查',
  rise: '比例上移',
  fall: '比例下移',
  near: '容差内',
}
const match: Record<CashClass, string> = {
  both: '两种算法都接近',
  amount: '只接近未取整结果',
  rounded: '只接近按分取整结果',
  different: '两种算法均有差异',
}
function Day({ day }: { day: Boundary['earlier'] }) {
  const price = day.type === 'ready' ? originals(day) : null
  return (
    <div className="ratio-day">
      <b>{day.date}</b>
      {day.type === 'ready' && price ? (
        <dl>
          <div>
            <dt>原收</dt>
            <dd>{price.raw} 元</dd>
          </div>
          <div>
            <dt>复权收盘</dt>
            <dd>{price.adjusted} 元</dd>
          </div>
          <div>
            <dt>收盘比例</dt>
            <dd>{shown(day.close, 10)}</dd>
          </div>
        </dl>
      ) : day.type === 'mixed' ? (
        <>
          <p>日内比例待查</p>
          <p>
            最低 {shown(day.low, 10)} · 最高 {shown(day.high, 10)}
          </p>
        </>
      ) : (
        <p>{day.type === 'missing' ? day.issue : '无法比较'}</p>
      )}
    </div>
  )
}
function Cash({ row }: { row: Comparable }) {
  const [amount, setAmount] = useState('')
  const [divisor, select] = useState<Divisor>('share')
  const example = useId()
  const v = amount ? compareCash(row, amount, divisor) : null
  return (
    <div className="ratio-cash">
      <h4>用实施公告试算</h4>
      <p id={example}>
        仅适用于全体股份等额派现。先核对两天分别是登记日和除息日，再按公告填写税前金额。只在本页计算。
      </p>
      <div className="ratio-fields">
        <label>
          公告单位
          <select
            value={divisor}
            onChange={e => {
              setAmount('')
              select(e.currentTarget.value as Divisor)
            }}
          >
            <option value="share">每股</option>
            <option value="ten">每十股</option>
          </select>
        </label>
        <label>
          含税现金（元）
          <input
            type="text"
            inputMode="decimal"
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
            aria-describedby={example}
            placeholder={divisor === 'share' ? '例如 0.125' : '例如 1.25'}
            value={amount}
            aria-invalid={!!v?.error}
            onChange={e => setAmount(e.currentTarget.value.slice(0, 24))}
          />
        </label>
        <button className="link" type="button" disabled={!amount} onClick={() => setAmount('')}>
          清除金额
        </button>
      </div>
      <div aria-live="polite" aria-atomic className="ratio-check">
        {v?.error ? (
          <p className="daily-alert">{v.error}</p>
        ) : v?.match ? (
          <>
            <strong data-match={v.match}>{match[v.match]}</strong> · 每股 {shown(v.perShare, 9)} 元
            <dl>
              <div>
                <dt>前日原收减派现</dt>
                <dd>{shown(v.price, 9)} 元</dd>
                <dd>偏差 {shown(v.exact.difference, 9, true)} 元</dd>
              </div>
              <div>
                <dt>扣减后按分取整</dt>
                <dd>{shown(v.rounded, 2)} 元</dd>
                <dd>偏差 {shown(v.nearest.difference, 9, true)} 元</dd>
              </div>
            </dl>
            <p>
              偏差为上面各价格减比例折算价。绝对值不超过 0.000001 元标为接近。按分取整时恰好半分向上。
            </p>
          </>
        ) : null}
      </div>
    </div>
  )
}

function Values({ row }: { row: Boundary }) {
  return (
    <section aria-label="两天价格与比例" data-result={row.type} className="ratio-values">
      <div className="ratio-overview" aria-live="polite">
        <strong>{names[row.type]}</strong>
        {'ppm' in row ? (
          <>
            <span>相对变化 {shown(row.ppm, 5, true)} ppm</span>
            <span>比例折算价 {shown(row.implied, 9)} 元</span>
            <span>等价差 {shown(row.equivalent, 9, true)} 元</span>
          </>
        ) : (
          <span>两日不能比较，不跳到更早的日期补算。</span>
        )}
      </div>
      <div className="ratio-days">
        <Day day={row.earlier} />
        <Day day={row.later} />
      </div>
      {'equivalent' in row ? <Cash row={row} /> : null}
    </section>
  )
}

type Filter = 'changed' | 'incomplete' | 'all'
const options = (rows: Boundary[], filter: Filter) =>
  rows.filter(({ type }) =>
    filter === 'changed'
      ? type === 'rise' || type === 'fall'
      : filter === 'incomplete'
        ? type === 'gap' || type === 'mixed'
        : true,
  )
const Dates = memo(function Dates({ rows }: { rows: Boundary[] }) {
  return rows.map(row => (
    <option key={row.later.date} value={row.later.date}>
      {row.later.date} · {names[row.type]}
    </option>
  ))
})

export default function RatioReview({
  raw,
  adjusted,
  access,
}: {
  raw: LongHistory
  adjusted: LongHistory
  access: PairAccess
}) {
  const { rows, counts: c, before } = useMemo(() => inspectRatios(raw, adjusted), [raw, adjusted])
  const changed = c.rise + c.fall
  const incomplete = c.gap + c.mixed
  const [filter, set] = useState<Filter>(changed ? 'changed' : incomplete ? 'incomplete' : 'all')
  const [index, select] = useState(0)
  const list = useMemo(() => options(rows, filter), [rows, filter])
  const row = list[index]
  return (
    <section aria-label="相邻日比例核对" className="ratio-review">
      <header>
        <h3>复权比例在哪两天之间变了？</h3>
        <p>
          {raw.symbol} · 仅用 {before}{' '}
          之前的两组日线。收盘比例等于比例前复权收盘价除以原收。切换日期不联网。
        </p>
      </header>
      <dl className="ratio-summary">
        {(
          [
            ['total', '相邻开市日', rows.length],
            ['rise', '比例上移', c.rise],
            ['fall', '比例下移', c.fall],
            ['near', '容差内', c.near],
            ['gap', '缺行', c.gap],
            ['mixed', '比例待查', c.mixed],
          ] as const
        ).map(([k, t, v]) => (
          <div key={k}>
            <dt>{t}</dt>
            <dd data-count={k}>{v} 对</dd>
          </div>
        ))}
      </dl>
      {rows.length ? (
        <div className="ratio-fields">
          <label>
            日期范围
            <select
              value={filter}
              onChange={e => {
                set(e.currentTarget.value as Filter)
                select(0)
              }}
            >
              <option value="changed" disabled={!changed}>
                比例变化 · {changed}
              </option>
              <option value="incomplete" disabled={!incomplete}>
                未比较 · {incomplete}
              </option>
              <option value="all">全部 · {rows.length}</option>
            </select>
          </label>
          <label>
            后一开市日
            <select value={row.later.date} onChange={e => select(e.currentTarget.selectedIndex)}>
              <Dates rows={list} />
            </select>
          </label>
          <div className="ratio-nav">
            <button
              className="link"
              type="button"
              disabled={index + 1 === list.length}
              onClick={() => select(index + 1)}
            >
              更早一对
            </button>
            <span>
              {index + 1} / {list.length}
            </span>
            <button className="link" type="button" disabled={!index} onClick={() => select(index - 1)}>
              更晚一对
            </button>
          </div>
        </div>
      ) : (
        <p>没有两天相邻的历史记录，不能计算比例变化。</p>
      )}
      {row ? <Values key={filter + row.later.date} row={row} /> : null}
      {row && row.type !== 'gap' && (
        <PairPrices
          key={filter + ':' + row.later.date}
          raw={raw}
          adjusted={adjusted}
          access={access}
          query={{ symbol: raw.symbol, start: row.earlier.date, end: row.later.date }}
        />
      )}
      <details>
        <summary>怎样看比例、等价差和缺行</summary>
        <p>
          同日分别以复权后的开、高、低、收除以对应原价。最大比例相对最小比例高出超过亿分之一时，标为待查。缺任一行优先标为缺行。一个缺日最多影响两对。
        </p>
        <p>
          相对变化为后日收盘比例除以前日收盘比例再减一。1 ppm 等于百万分之一。绝对值超过 1 ppm
          才标变化。约数仅供阅读，判定使用本机读取到的数值。
        </p>
        <p>
          比例折算价为前日原收乘以前日比例，再除以后日比例。前日原收减去折算价得到等价差。比例变化不能确认公司行为，金额接近也不能据此回填交易所昨收。
        </p>
      </details>
      <p>仅供历史核对。两份千日记录来自同一服务，复权结果可能重算，不能代表当时可见的价格或调整系数。</p>
    </section>
  )
}
