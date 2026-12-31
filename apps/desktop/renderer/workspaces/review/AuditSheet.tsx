import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { Sheet } from '@stock/ui'
import type { IntakeAudit } from '@stock/contracts'

const labels = { missed: '漏选', kept: '维持暂放', unknown: '待证' }
const filters = ['全部', '漏选', '维持暂放', '待证'] as const
type Category = (typeof filters)[number]

export function AuditSheet({ audit, close }: { audit: IntakeAudit; close: () => void }) {
  const [filter, apply] = useState<Category>('全部')
  const { counts, selected, frozen, reported } = audit
  const eligible = counts.reduce((total, row) => total + row.eligible, 0)
  const waiting = counts.reduce((total, row) => total + row.waiting, 0)
  const matches = (category: Category) =>
    selected.filter(n => category === '全部' || (n.finding && labels[n.finding.state] === category))
  return (
    <Sheet title="暂放抽查 · 12 月" className="origin-audit" onClose={close}>
      <p className="muted">
        {audit.draw} 抽查　{reported ? reported + ' 复核完成' : '尚未复核'}　·　演示档案
      </p>
      <h3>
        到期 {eligible} 条，{eligible <= 10 ? '全部复核' : '抽查 ' + selected.length + ' 条'}
      </h3>
      <p>另有 {waiting} 条仍在观察。漏选单列，不追记收益。</p>
      <div className="audit-totals">
        {counts.map(g => (
          <div key={g.group}>
            <b>{g.group}</b>
            <span>
              抽 {selected.filter(n => n.observation.group === g.group).length} / 到期 {g.eligible}
            </span>
            <span>观察中 {g.waiting}</span>
          </div>
        ))}
      </div>
      <details className="audit-rule">
        <summary>{frozen.slice(5, 10)} 固定的抽查规则</summary>
        <p>
          {audit.rule}　{frozen.slice(0, 10)} {frozen.slice(11, 19)} 上海时间固定。使用种子 {audit.seed}
          ，分别打乱原因顺序和各组内编号。每组依次取一条，跳过取完的组，最多十条。到期不足十条则全查。
        </p>
        <p>只有当时可以取得、却遗漏的证据才算漏选。之后才发布的材料和股价变化不改变原判断。</p>
      </details>
      {reported && (
        <div role="group" aria-label="按复核结果筛选" className="audit-filters">
          {filters.map(g => (
            <button
              className={'button' + (filter === g ? ' primary' : '')}
              key={g}
              aria-pressed={filter === g}
              onClick={() => apply(g)}
            >
              {g} {matches(g).length}
            </button>
          ))}
        </div>
      )}
      <div className="audit-entries" key={filter}>
        {matches(filter).map(n => (
          <details key={n.key} data-audit={n.key}>
            <summary>
              <ChevronRight size={15} aria-hidden />
              <b>{n.company}</b>
              <span>{n.observation.group}</span>
              <time>{n.observation.due.slice(5)} 到期</time>
              <strong>{n.finding ? labels[n.finding.state] : '待复核'}</strong>
            </summary>
            <section>
              <small>
                {n.key}　{n.filed.slice(0, 10)} {n.filed.slice(11, 19)}　{n.source}
              </small>
              <p>{n.original}</p>
              <p>
                {n.judge}　{n.reason}
              </p>
              {n.finding && (
                <>
                  <p>
                    <b>复核证据　</b>
                    {n.finding.evidence}
                  </p>
                  <p>
                    <b>之后怎么查　</b>
                    {n.finding.nextStep}
                  </p>
                </>
              )}
            </section>
          </details>
        ))}
        {!matches(filter).length && <p role="status">本轮没有此类记录。</p>}
      </div>
    </Sheet>
  )
}
