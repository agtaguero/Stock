import { useId, useRef } from 'react'
import type { TrialArchive, TrialSample } from '@stock/contracts'
import { pct } from './Cost'

function overlap(archive: TrialArchive) {
  const rows = ['L006', 'L007'].map(k => {
    const row = archive.samples.find(s => s.id === k)
    if (!row || row.name !== '松云材料' || archive.curve[row.point]?.day !== row.day) return null
    const dates = archive.curve.slice(row.point + 1, row.point + 6).map(x => x.day)
    return dates.length === 5 ? { ...row, dates } : null
  })
  const [first, second] = rows
  if (!first || !second) return null
  const common = first.dates.filter(day => second.dates.includes(day))
  if (common.length !== 4) return null
  return { rows: [first, second], common }
}

// The local return path does not change the selected cohort, sort order,
// chart, query, or listbox. Replace this disclosure as soon as the ID changes.
export function SampleLink({ archive, picked }: { archive: TrialArchive; picked: TrialSample }) {
  const summary = useRef<HTMLElement>(null)
  const details = useRef<HTMLDetailsElement>(null)
  const id = useId()
  const cross = picked.id === 'L001' && picked.day === '01-07' && picked.name === '云桥电力'
  const pair = picked.id === 'L006' || picked.id === 'L007' ? overlap(archive) : null
  if (!cross && !pair) return null
  const close = () => {
    if (details.current) details.current.open = false
    summary.current?.focus()
  }
  return (
    <details className="sample-links" ref={details}>
      <summary ref={summary} id={id}>
        {cross ? 'L001 · 对照两种入场时点' : 'L006 与 L007 · 核对重叠日'}
      </summary>
      <section aria-labelledby={id}>
        {cross ? (
          <>
            <div className="sample-entries">
              <div>
                <b>放量延续 v3.2</b>
                <span>信号日收盘 · 01-07</span>
                <span>入场价缺失</span>
                <strong>毛收益 +{pct(picked.grossBp)}</strong>
              </div>
              <div>
                <b>低换手反转 v1</b>
                <span>下一交易日 09:30 · 01-08</span>
                <span>入场价缺失</span>
                <strong>对照示例 +1.2%</strong>
              </div>
            </div>
            <p>
              原型用一位小数显示 +{(picked.grossBp / 100).toFixed(1)}%。v3.2 留档扣费后为 +
              {pct(picked.netBp)}
              。两个策略的入场时点不同，不能用现价补入场价，也不能据此判断哪种方法更好。
            </p>
          </>
        ) : (
          pair && (
            <>
              <p>从各自信号日后数五个交易日。带下划线的是两条记录共同持有的日期。</p>
              {pair.rows.map(row => (
                <div className="sample-period" key={row.id}>
                  <b>
                    {row.id} · {row.day} 触发
                  </b>
                  <ol aria-label={row.id + ' 持有期'}>
                    {row.dates.map(day => {
                      const common = pair.common.includes(day)
                      return (
                        <li key={day} data-common={common}>
                          {day}
                          {common && <span className="sr-only"> 重叠</span>}
                        </li>
                      )
                    })}
                  </ol>
                </div>
              ))}
              <p>
                共重叠 {pair.common.length} 天。保留两条，L007 并入
                L006，只计一次。原始成绩不变，独立样本总数待核。
              </p>
            </>
          )
        )}
        <button className="link" type="button" onClick={close}>
          返回 {picked.id}
        </button>
      </section>
    </details>
  )
}
