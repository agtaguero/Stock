import { useMemo, useState } from 'react'
import type { DailyPoint, DailySeries, LocalEdition } from '@stock/contracts'
import { afterDay, problem, sources, stamp, whole, yuan } from './values'
import { findings, reconcile } from './reconcile'

export function Compare({
  points,
  index,
  current,
  editions,
  jump,
}: {
  points: DailyPoint[]
  index: number
  current: LocalEdition
  editions: LocalEdition[]
  jump: (index: number) => void
}) {
  const options = editions.filter(e => e.id !== current.id)
  const [id, choose] = useState(
    () => options.find(e => e.summary.source !== current.summary.source)?.id ?? options[0]!.id,
  )
  const [other, show] = useState<DailySeries | null>(null)
  const [busy, pending] = useState(false)
  const [error, warn] = useState('')
  const report = useMemo(() => (other ? reconcile(points, other) : null), [points, other])
  const result = report?.rows[index]
  const exception = report?.rows.filter(r => r.state !== 'equal')
  const label = (e: LocalEdition) => sources[e.summary.source] + ' #' + e.id
  async function compare() {
    if (busy) return
    pending(true)
    warn('')
    show(null)
    const end = points.at(-1)!
    try {
      const next = await window.guanchao.dailySeries({
        version: id,
        query: end.symbol,
        before: afterDay(end.date),
      })
      if (next.edition.id !== id || (next.symbol && next.symbol !== end.symbol))
        throw new Error('对照数据与所选证券或版本不一致')
      show(next)
    } catch (error) {
      warn(problem(error))
    } finally {
      pending(false)
    }
  }
  return (
    <details className="local-source source-compare">
      <summary>核对另一版本或来源　·　按相同代码与交易日对齐</summary>
      <div className="local-actions">
        <span>{label(current)} 与</span>
        <select
          aria-label="对照日线版本"
          disabled={busy}
          value={id}
          onChange={e => {
            choose(Number(e.target.value))
            show(null)
            warn('')
          }}
        >
          {options.map(e => (
            <option key={e.id} value={e.id}>
              {label(e)} · {stamp(e.committed)}
            </option>
          ))}
        </select>
        <button className="button" type="button" disabled={busy} onClick={() => void compare()}>
          {busy ? '正在核对' : '核对本页'}
        </button>
      </div>
      {error && (
        <p role="alert" className="warning">
          {error}
        </p>
      )}
      {other && report && result && (
        <>
          <div className="compare-totals" role="status">
            <b>
              {points[0]!.symbol} · 本页 {points.length} 日
            </b>
            {Object.entries(findings).map(([key, n]) => {
              const count = report.counts[key as keyof typeof findings]
              return count > 0 ? (
                <span key={key} className={key !== 'equal' ? 'warning' : ''}>
                  {n} {count} 日
                </span>
              ) : null
            })}
            {!!exception?.length && (
              <button
                className="link"
                type="button"
                onClick={() => jump((exception.find(r => r.index > index) ?? exception[0]!).index)}
              >
                定位下一处待核
              </button>
            )}
          </div>
          <div className="local-table">
            {result.peer ? (
              <table>
                <caption>
                  {result.date}　·　{findings[result.state]}　·　两行分别来自 #{result.revision} 和 #
                  {result.peer.revision}
                </caption>
                <thead>
                  <tr>
                    <th>字段</th>
                    <th>{label(current)}</th>
                    <th>{label(other.edition)}</th>
                    <th>结果</th>
                  </tr>
                </thead>
                <tbody>
                  {result.fields.map(f => {
                    const format = (v: number | null) =>
                      v === null ? '—' : f.key === 'volumeShares' ? whole(v) : yuan(v)
                    return (
                      <tr key={f.key} className={f.state === 'equal' ? '' : 'warning'}>
                        <th scope="row">{f.label}</th>
                        <td>{format(f.left)}</td>
                        <td>{format(f.right)}</td>
                        <td>{f.state === 'equal' ? '一致' : f.state === 'partial' ? '缺项' : '不同'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            ) : (
              <p>
                {result.date}　·　{label(other.edition)}{' '}
                {other.symbol ? findings[result.state] : '没有这只证券'}。未用其他日期或证券补齐。
              </p>
            )}
          </div>
          <div className="local-actions">
            <button className="link" disabled={index === 0} onClick={() => jump(index - 1)}>
              上一条记录
            </button>
            <button
              className="link"
              disabled={index === points.length - 1}
              onClick={() => jump(index + 1)}
            >
              下一条记录
            </button>
          </div>
        </>
      )}
      <p className="muted">
        以当前页日期为准，取对照版本截至本页末日的最近 240
        条记录。对齐后逐项比较原始分、股数。缺项或超出范围单列。不同文件可能来自同一上游，不判定哪方正确，也不会覆盖原值。
      </p>
    </details>
  )
}
