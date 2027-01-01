import { useState } from 'react'
import { shanghaiStamp, type SessionStock, type SessionTable } from '@stock/contracts'
import { rowDirection, safePercent, type Row } from './sessionRows'
import { groupName, labels, moves, reference, type Shift, type Subset } from './sessionShift'
import './session-shift.css'

function Missing({ rows }: { rows: Row[] }) {
  const [offset, turn] = useState(0)
  const width = 12
  const page = offset < rows.length ? offset : 0
  return (
    <details className="shift-absent">
      <summary>仅前日 {rows.length} 只 · 当日表中未见</summary>
      <p>不在下方当日列表。可能涉及范围、缺行或资料修订，不能据此判断停牌、退市或上市。</p>
      <div className="shift-codes">
        {rows.slice(page, page + width).map(({ entry, name }) => (
          <span key={entry.symbol}>
            {entry.symbol}
            {name ? ' · ' + name : ''}
          </span>
        ))}
      </div>
      {rows.length > width && (
        <div className="table-page">
          <button type="button" className="link" disabled={!page} onClick={() => turn(page - width)}>
            前一组代码
          </button>
          <span>
            {page + 1}–{Math.min(page + width, rows.length)} / {rows.length}
          </span>
          <button
            type="button"
            className="link"
            disabled={page + width >= rows.length}
            onClick={() => turn(page + width)}
          >
            后一组代码
          </button>
        </div>
      )}
    </details>
  )
}

export function ShiftGrid({
  before,
  date,
  shift,
  selected,
  choose,
}: {
  before: SessionTable
  date: string
  shift: Shift
  selected: Subset | null
  choose: (v: Subset | null) => void
}) {
  function filter(id: Subset, title?: string) {
    const n = shift.select(id).length
    const label = groupName(id)
    return (
      <button
        type="button"
        className="shift-count"
        data-group={id}
        aria-pressed={selected === id}
        aria-label={label + ' ' + n + ' 只'}
        disabled={!n}
        onClick={() => choose(id === selected ? null : id)}
      >
        {title && <span>{title}</span>}
        <b>{n}</b>
      </button>
    )
  }
  return (
    <section className="shift-grid" aria-label="两日涨跌对照">
      <div className="shift-stamp">
        <strong>
          {before.date} → {date}
        </strong>
        <div className="shift-groups">
          {filter('shared', '两日都有')}
          {filter('onlyAfter', '仅当日')}
        </div>
      </div>
      <div className="shift-panes">
        <table>
          <caption>行是前日，列是当日 · 单位为只</caption>
          <thead>
            <tr>
              <th scope="col">方向</th>
              {moves.map(m => (
                <th key={m} scope="col" data-move={m}>
                  {labels[m]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {moves.map(i => (
              <tr key={i}>
                <th scope="row" data-move={i}>
                  {labels[i]}
                </th>
                {moves.map(j => (
                  <td key={j}>{filter(`${i}-${j}`)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <div className="shift-ref">
          <p>共同代码 · 当日昨收参考与前日收盘</p>
          <div className="shift-groups">
            {filter('same', '相同')}
            {filter('changed', '不同')}
            {filter('missing', '缺参考')}
          </div>
          {filter('redirected', '改用前收后方向改变')}
          <p>两天各用本表昨收参考算涨跌。方向变化按整数分核对，不修订原价。</p>
        </div>
      </div>
      {shift.onlyBefore.length ? (
        <Missing rows={shift.onlyBefore} />
      ) : (
        <p className="shift-absent">仅前日 0 只</p>
      )}
      <details>
        <summary>核对每日家数、前日来源和排除项</summary>
        <table className="shift-days">
          <caption>已应用范围和查找条件 · 各日含单日独有代码</caption>
          <thead>
            <tr>
              <th scope="col">样本</th>
              {moves.map(m => (
                <th key={m} scope="col">
                  {labels[m]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shift.counts.map((counts, i) => (
              <tr key={i}>
                <th scope="row">{['前日', '当日', '仅前日', '仅当日'][i]}</th>
                {moves.map(m => (
                  <td key={m}>{counts[m]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          发财树 MoneyTree · {before.date} 原价表。北京时间发起 {shanghaiStamp(before.requestedAt)}，收到{' '}
          {shanghaiStamp(before.receivedAt)}，校验 {shanghaiStamp(before.checkedAt)}。
        </p>
        <p className="shift-origin">
          已读 {before.total} 行 · 范围外 {before.outside} · 价格异常 {before.badPrice} · 量额异常{' '}
          {before.badActivity} · 表内 {before.entries.length} 条
        </p>
        <p>
          表格只统计当前范围和查找条件下的共同代码。两份历史文件来自两次查询，代码相同也不保证证券身份未变。
        </p>
      </details>
      <div className="shift-stamp">
        <span role="status">
          {selected
            ? groupName(selected) + ' · ' + shift.select(selected).length + ' 只'
            : '点数字筛选下方当日列表'}
        </span>
        {selected && (
          <button type="button" className="link" onClick={() => choose(null)}>
            取消分组
          </button>
        )}
      </div>
    </section>
  )
}

export function ShiftRow({
  before,
  current,
  yuan,
}: {
  before?: SessionStock
  current: SessionStock
  yuan: (n: number | null) => string
}) {
  if (!before) return <p className="shift-compare">前日表未见此代码，不用当前参考价填补前收。</p>
  const flag = reference(before, current)
  return (
    <p className="shift-compare">
      前日收盘 {yuan(before.closeFen)} 元（{safePercent(before)}） · {labels[rowDirection(before)]} →{' '}
      {labels[rowDirection(current)]}。
      {flag.mark === 'same'
        ? '当日参考与前收相同。'
        : flag.mark === 'missing'
          ? '当日缺参考，方向待核。'
          : '当日参考与前收不同。若改用前收，方向' +
            (flag.redirected ? '变为' : '仍为') +
            labels[flag.alternative] +
            '。'}
    </p>
  )
}
