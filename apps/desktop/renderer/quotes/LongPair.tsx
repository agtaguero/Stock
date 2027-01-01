import { useMemo, useState } from 'react'
import type { LongHistory } from '@stock/contracts'
import { Segmented } from '@stock/ui'
import { compareLong, displayPrice, type PairDay, type PriceKey } from './longHistory'

const fields: [PriceKey, string][] = [
  ['open', '开盘'],
  ['high', '最高'],
  ['low', '最低'],
  ['last', '收盘'],
]
const widths = [
  ['60', '近 60 日'],
  ['250', '近 250 日'],
  ['all', '全部'],
] as const

function prepare(rows: PairDay[], key: PriceKey) {
  const values = rows
    .flatMap(r => [r.raw?.[key], r.adjusted?.[key]])
    .filter((v): v is number => v !== undefined)
  const max = Math.max(...values),
    min = Math.min(...values)
  const x = (i: number) => (rows.length === 1 ? 500 : 12 + (i / (rows.length - 1)) * 976)
  const y = (v: number) => (max === min ? 100 : 188 - ((v - min) / (max - min)) * 176)
  function path(side: 'raw' | 'adjusted') {
    let d = '',
      first = true
    rows.forEach((r, i) => {
      const value = r[side]?.[key]
      if (value === undefined) {
        first = true
        return
      }
      const point = x(i).toFixed(3) + ' ' + y(value).toFixed(3)
      if (first && !rows[i + 1]?.[side]) d += 'M' + point + 'h0.01'
      else d += (first ? 'M' : 'L') + point
      first = false
    })
    return d
  }
  return { min, max, x, y, raw: path('raw'), adjusted: path('adjusted') }
}

function Overview({
  raw,
  adjusted,
  rows,
  field,
}: {
  raw: LongHistory
  adjusted: LongHistory
  rows: PairDay[]
  field: PriceKey
}) {
  const [index, move] = useState(rows.length - 1)
  const plot = useMemo(() => prepare(rows, field), [rows, field])
  const day = rows[index]!
  const a = day.raw?.[field],
    b = day.adjusted?.[field]
  const delta = a === undefined || b === undefined ? null : b - a
  const rawText = a === undefined ? '缺行' : displayPrice(raw, a) + ' 元'
  const adjustedText = b === undefined ? '缺行' : displayPrice(adjusted, b) + ' 元'
  const change =
    delta === null
      ? '不可比较'
      : delta === 0
        ? '相同'
        : (delta > 0 ? '+' : '−') +
          (Math.abs(delta) < 1e-6 ? '不足 0.000001' : Math.abs(delta).toFixed(6)) +
          ' 元'
  const pick = (el: SVGSVGElement, x: number) => {
    const box = el.getBoundingClientRect()
    if (box.width > 0)
      move(
        Math.min(
          rows.length - 1,
          Math.max(
            0,
            Math.round(((((x - box.left) / box.width) * 1000 - 12) / 976) * (rows.length - 1)),
          ),
        ),
      )
  }
  return (
    <div className="long-overview">
      <div className="long-details" aria-live="polite">
        <div>
          <span className="long-key raw">原价</span>
          <b>{rawText}</b>
        </div>
        <div>
          <span className="long-key adjusted">比例前复权</span>
          <b>{adjustedText}</b>
        </div>
        <div>
          <span>复权价 − 原价</span>
          <b>{change}</b>
        </div>
      </div>
      <div className="long-chart">
        <svg
          viewBox="0 0 1000 200"
          preserveAspectRatio="none"
          aria-hidden="true"
          onPointerDown={e => {
            e.currentTarget.setPointerCapture(e.pointerId)
            pick(e.currentTarget, e.clientX)
          }}
          onPointerMove={e => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) pick(e.currentTarget, e.clientX)
          }}
        >
          {[12, 56, 100, 144, 188].map(n => (
            <line key={n} x1="0" x2="1000" y1={n} y2={n} />
          ))}
          <path className="raw" d={plot.raw} />
          <path className="adjusted" d={plot.adjusted} />
          <line className="long-guide" x1={plot.x(index)} x2={plot.x(index)} y1="0" y2="200" />
          {a !== undefined && (
            <line
              className="raw long-dot"
              x1={plot.x(index)}
              x2={plot.x(index)}
              y1={plot.y(a)}
              y2={plot.y(a) + 0.01}
            />
          )}
          {b !== undefined && (
            <line
              className="adjusted long-dot"
              x1={plot.x(index)}
              x2={plot.x(index)}
              y1={plot.y(b)}
              y2={plot.y(b) + 0.01}
            />
          )}
        </svg>
        <div className="long-bounds" aria-hidden="true">
          <span>{plot.max.toFixed(6)}</span>
          {plot.max !== plot.min && <span>{plot.min.toFixed(6)}</span>}
        </div>
        <div className="long-axis">
          <span>{rows[0].date}</span>
          <span>{rows.at(-1)!.date}</span>
        </div>
        <input
          type="range"
          min="1"
          max={rows.length}
          value={index + 1}
          aria-label="同日价格位置"
          aria-valuetext={day.date + '，原价 ' + rawText + '，比例前复权 ' + adjustedText}
          onChange={e => move(e.currentTarget.valueAsNumber - 1)}
        />
      </div>
      <div className="long-skip">
        <button className="link" type="button" disabled={!index} onClick={() => move(index - 1)}>
          前一日
        </button>
        <strong>{day.date}</strong>
        <button
          className="link"
          type="button"
          disabled={index + 1 === rows.length}
          onClick={() => move(index + 1)}
        >
          后一日
        </button>
      </div>
      <details>
        <summary>查看当天接口返回的四价</summary>
        <div className="daily-table" role="region" aria-label="所选日四价" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th>元</th>
                <th>原价</th>
                <th>比例前复权</th>
              </tr>
            </thead>
            <tbody>
              {fields.map(([key, label]) => (
                <tr key={key}>
                  <th scope="row">{label}</th>
                  <td>{day.raw?.[key]?.toFixed(2) ?? '缺行'}</td>
                  <td>{day.adjusted?.[key]?.toString() ?? '缺行'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>表中显示本机读取到的数值。比例前复权为计算值，图上保留六位小数。差额按舍入前的数值计算。</p>
      </details>
    </div>
  )
}

export default function LongPair({ raw, adjusted }: { raw: LongHistory; adjusted: LongHistory }) {
  const result = useMemo(() => compareLong(raw, adjusted), [raw, adjusted])
  const [field, setField] = useState<PriceKey>('last')
  const [span, setSpan] = useState<(typeof widths)[number][0]>('all')
  const rows = useMemo(
    () => (span === 'all' ? result.rows : result.rows.slice(-Number(span))),
    [span, result],
  )
  return (
    <section className="long-pair" aria-label="两种价格同日对照">
      <div className="long-tools">
        <Segmented label="对照价格" value={field} options={fields} onChange={setField} />
        <Segmented label="价格时段" value={span} options={widths} onChange={setSpan} />
      </div>
      <p role="status">
        全段共同 {result.matched} 日 · 仅原价 {result.rawOnly} 日 · 仅复权 {result.adjustedOnly} 日 ·
        均缺 {result.neither} 日
      </p>
      {rows.length ? (
        <Overview key={span} raw={raw} adjusted={adjusted} rows={rows} field={field} />
      ) : (
        <p>没有已核对日历内的历史记录。</p>
      )}
      <p>
        按较早的请求日 {result.before} 截止。排除当天及之后 {result.ignored} 条、日历待核{' '}
        {result.outside} 条。两条线使用同一价格轴，缺行处断开。价格重合时实线与虚线会重叠。
      </p>
      <p>
        两种价格来自同一服务，差异不能直接证明除权、分红或停牌。复权结果可能随查询时间变化，不代表当时可知的价格。
      </p>
    </section>
  )
}
