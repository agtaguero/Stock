import { useEffect, useState } from 'react'
import type { ResearchStatus } from '@stock/contracts'
import { Billing, Logs, Reports } from './Records'
import { phases, scenarios, planPage } from './model'

type Selection = {
  data: ResearchStatus
  area: 'billing' | 'reports' | 'log'
  disabled: boolean
  plan: number | null
  choose: (plan: number | null) => void
}

export function Archive({ data, area, plan, choose, disabled }: Selection) {
  const { database, location, plan: current } = data
  const [archive, setArchive] = useState<ResearchStatus | null>(null)
  const [failed, fail] = useState(false)
  const [retry, repeat] = useState(0)
  const { ids, earlier, later } = planPage(current.id, plan)
  useEffect(() => {
    fail(false)
    setArchive(null)
    if (plan === null) return
    let live = true
    window.guanchao.research({ plan }).then(
      result => {
        if (!live) return
        if (
          result.database !== database ||
          result.location !== location ||
          result.plan.id !== plan ||
          plan >= current.id
        ) {
          fail(true)
          return
        }
        setArchive(result)
      },
      () => {
        if (live) fail(true)
      },
    )
    return () => {
      live = false
    }
  }, [plan, database, location, current.id, current.revision, retry])

  const selected = plan === null ? data : archive?.plan.id === plan ? archive : null
  return (
    <>
      {ids.length > 0 && (
        <div className="rs-archive">
          <select
            disabled={disabled}
            aria-label="查看计划记录"
            value={plan ?? current.id}
            onChange={e => {
              const id = Number(e.target.value)
              choose(id === current.id ? null : id)
            }}
          >
            <option value={current.id}>本次计划 #{current.id}</option>
            {ids.map(id => (
              <option key={id} value={id}>
                历史计划 #{id}
              </option>
            ))}
          </select>
          {earlier !== null && (
            <button className="link" disabled={disabled} onClick={() => choose(earlier)}>
              更早一页
            </button>
          )}
          {later !== null && (
            <button className="link" disabled={disabled} onClick={() => choose(later)}>
              较新一页
            </button>
          )}
          {plan !== null && selected && (
            <span>
              {phases[selected.plan.phase]} · {scenarios[selected.plan.options.scenario ?? 'normal']} ·
              只读
            </span>
          )}
        </div>
      )}
      {selected ? (
        <section key={selected.plan.id}>
          {area === 'reports' && <Reports data={selected} />}
          {area === 'billing' && <Billing data={selected} archived={plan !== null} />}
          {area === 'log' && <Logs data={selected} />}
        </section>
      ) : failed ? (
        <p role="alert" className="rs-advice">
          未能读取计划 #{plan} 的记录。
          <button className="link" onClick={() => repeat(n => n + 1)}>
            重新读取
          </button>
        </p>
      ) : (
        <p role="status" className="rs-muted">
          正在核对计划 #{plan}…
        </p>
      )}
    </>
  )
}
