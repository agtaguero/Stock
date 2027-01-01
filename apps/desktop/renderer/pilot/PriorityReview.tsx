import { useId, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { groups, labels, priority } from './priority'

function Limit({
  title,
  held,
  value,
  change,
}: {
  title: string
  held: number
  value: number
  change: (n: number) => void
}) {
  return (
    <label className="hold-track">
      <span className="hold-line">
        <b>{title}</b>
        <span>
          {value + held + 1} − 个人 {held} − 外部待核 1 = {value} 格
        </span>
      </span>
      <input
        type="range"
        min={0}
        max={12}
        step={1}
        value={value}
        aria-label={title + '可用上限'}
        aria-valuetext={value + ' 格'}
        onChange={e => change(e.currentTarget.valueAsNumber)}
      />
    </label>
  )
}
const names = (ids: number[]) => (ids.length ? ids.map(n => labels[n]).join('、') : '两项均未排入')

export function PriorityReview() {
  const [open, show] = useState(false)
  const [short, setShort] = useState(12)
  const [week, setWeek] = useState(7)
  const [policy, setPolicy] = useState(3)
  const ref = useId()
  const { cap, held, table, reclaimed, needed, balance, fixed, received } = priority(short, week, policy)
  return (
    <div className="priority-review">
      <button
        type="button"
        className="priority-toggle"
        aria-expanded={open}
        aria-controls={ref}
        onClick={() => show(!open)}
      >
        <ChevronDown size={16} aria-hidden />
        总监晚一秒排队，谁能让位？
      </button>
      <section id={ref} hidden={!open} aria-label="跨批额度试算">
        {open && (
          <>
            <p>
              首批已占 7 格。下一秒总监需要 2 格，持仓风险复核需要 1
              格。调整两个窗口，看看哪些可选事项能够推迟。虚构试算，不改变上方的预留。
            </p>
            <div className="priority-columns">
              <div>
                <Limit title="短期" held={3} value={short} change={setShort} />
                <Limit title="本周" held={8} value={week} change={setWeek} />
                <label className="cloud-field">
                  事先允许推迟
                  <select value={policy} onChange={e => setPolicy(Number(e.currentTarget.value))}>
                    {groups.map((name, i) => (
                      <option key={name} value={i}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="priority-moves">
                  {table.map(({ id, name, used, allow, moved }) => (
                    <div key={id}>
                      <span>
                        {name} · {used} 格
                      </span>
                      <b>{moved ? '让给' + labels[moved] : allow ? '本轮保留' : '固定'}</b>
                    </div>
                  ))}
                </div>
              </div>
              <div className="priority-summary" role="status" aria-atomic="true">
                <span>本轮排入</span>
                <strong>{names(received)}</strong>
                <span>若全固定 · {names(fixed)}</span>
                <div
                  className="priority-bar"
                  role="img"
                  aria-label={'上限 ' + cap + ' 格，已占 ' + held + ' 格'}
                >
                  {Array.from({ length: 12 }, (_, i) => (
                    <i
                      key={i}
                      data-kind={
                        i >= cap
                          ? i < held
                            ? 'over'
                            : 'closed'
                          : i >= held
                            ? 'free'
                            : i >= held - needed
                              ? 'new'
                              : 'old'
                      }
                    />
                  ))}
                </div>
                <div className="priority-key">
                  <span>
                    <i data-kind="old" />
                    保留 {7 - reclaimed}
                  </span>
                  {needed > 0 && (
                    <span>
                      <i data-kind="new" />
                      新增 {needed}
                    </span>
                  )}
                  {balance < 0 && (
                    <span>
                      <i data-kind="over" />
                      其中超限 {-balance}
                    </span>
                  )}
                  {balance > 0 && (
                    <span>
                      <i data-kind="free" />
                      可用 {balance}
                    </span>
                  )}
                </div>
                <span>两窗取小 · 上限 {cap} 格</span>
                <b>
                  原 7 − 让出 {reclaimed} + 新增 {needed} = {held} 格
                </b>
                <strong>{balance < 0 ? '待缩减 ' + -balance + ' 格' : '余 ' + balance + ' 格'}</strong>
                <p>
                  {balance < 0
                    ? '上限低于早先预留。两份新任务都不能排入，原任务交接前需要重新核对。'
                    : received.length === 2
                      ? '两项均已预留，交接前仍要重验权限和并发席位。'
                      : received.length === 1
                        ? '另一项的完整额度不足，不调换型号，不补发。'
                        : '可推迟的份额仍不够，保留原有任务。'}
                </p>
              </div>
            </div>
            <p>
              依次考虑公共整理、D
              的额外探索和普通提取。任务整笔让出，多余的格数留在同一窗口。仅限同一计划、同一许可下未交接的项目。在途、待核和受控对照不能让位。
            </p>
          </>
        )}
      </section>
    </div>
  )
}
