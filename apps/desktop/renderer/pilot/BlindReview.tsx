import { useState, type KeyboardEvent } from 'react'
import { CalendarRange, LockKeyhole } from 'lucide-react'
import book from '../../../../docs/evidence/p2/blind.json'
import './blind.css'

const days = book.days
const last = days.length - 1
type Sample = (typeof days)[number]['records'][number]
function Detail({ sample }: { sample: Sample }) {
  const complete = sample.observed === book.horizon
  return (
    <aside className="blind-detail" role="status" aria-atomic>
      <span>
        {sample.id} · {sample.name}
      </span>
      <h4>{complete ? '观察期已满' : '还在观察'}</h4>
      <div className="blind-dots" aria-hidden="true">
        {Array.from({ length: book.horizon }, (_, i) => (
          <i key={i} data-past={i < sample.observed} />
        ))}
      </div>
      <strong>
        已观察 {sample.observed}/{book.horizon} 个交易日
      </strong>
      <p>
        从 {sample.signal} 触发后的首个交易日起计。{sample.review} 收盘后
        {complete ? '已到复核时点。' : '再复核。'}
      </p>
      <p>
        {sample.mergedInto
          ? '与 ' + sample.mergedInto + ' 合并，不重复计数。'
          : complete
            ? '计入本版有效进度，逐笔结果仍遮盖。'
            : '尚未计入有效进度，不能提前看结果。'}
      </p>
    </aside>
  )
}

export default function BlindReview() {
  const [at, move] = useState(last)
  const today = days[at]!
  const [choice, pick] = useState(today.records.at(-1)?.id ?? '')
  const selected = today.records.find(r => r.id === choice)
  function jump(index: number) {
    move(index)
    const records = days[index]!.records
    pick(current => (records.some(r => r.id === current) ? current : (records.at(-1)?.id ?? '')))
  }
  const arrow = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const count = today.records.length
    const desired = {
      Home: 0,
      End: count - 1,
      ArrowUp: i - 1,
      ArrowLeft: i - 1,
      ArrowDown: i + 1,
      ArrowRight: i + 1,
    }[e.key]
    if (desired === undefined || e.nativeEvent.isComposing) return
    e.preventDefault()
    e.stopPropagation()
    const next = Math.min(count - 1, Math.max(0, desired))
    pick(today.records[next]!.id)
    e.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
  }
  const latest = days[last]!
  return (
    <section className="blind" aria-label="放量延续新盲样">
      <div className="blind-time">
        <span>
          <CalendarRange size={16} aria-hidden /> {today.date} · {today.session ? '收盘后' : '休市'}
        </span>
        <input
          type="range"
          aria-label="查看近 30 天的进度"
          min={0}
          max={last}
          aria-valuetext={
            today.date + '，已收 ' + today.records.length + ' 条，有效 ' + today.effective + ' 条'
          }
          value={at}
          onChange={e => jump(e.currentTarget.valueAsNumber)}
        />
        <div>
          <button type="button" className="link" onClick={() => jump(0)}>
            冻结日
          </button>
          <button type="button" className="link" onClick={() => jump(last)}>
            回到 {latest.date.slice(5)}
          </button>
        </div>
      </div>
      <section className="blind-totals" aria-label="有效进度">
        <div>
          <span>本版收录</span>
          <strong>{today.records.length} 条</strong>
        </div>
        <div>
          <span>已到期</span>
          <strong>{today.mature} 条</strong>
        </div>
        <div>
          <span>有效进度</span>
          <strong>
            {today.effective}/{book.required}
          </strong>
        </div>
        <div>
          <LockKeyhole size={17} aria-hidden />
          <span>
            未揭盲
            <br />
            不展示逐笔收益
          </span>
        </div>
      </section>
      {selected ? (
        <div className="blind-body">
          <div className="blind-list" role="group" aria-label="截至所选日收录的信号">
            <div aria-hidden="true">
              <span>编号</span>
              <span>触发日</span>
              <span>虚构证券</span>
              <span>进度</span>
            </div>
            {today.records.map((r, i) => (
              <button
                key={r.id}
                type="button"
                tabIndex={r === selected ? 0 : -1}
                aria-pressed={r === selected}
                onClick={() => pick(r.id)}
                onKeyDown={e => arrow(e, i)}
              >
                <b>{r.id}</b>
                <span>{r.signal.slice(5)}</span>
                <span>{r.name}</span>
                <span>
                  {r.observed}/{book.horizon}
                </span>
              </button>
            ))}
          </div>
          <Detail sample={selected} />
        </div>
      ) : (
        <p role="status" className="blind-empty">
          截至所选日没有收录新盲样。规则冻结后从 {book.first} 起收录，旧样本不再用于独立验证。
        </p>
      )}
      <div className="blind-notes">
        <div>
          <h4>哪些样本可以算进来？</h4>
          <p>
            2026-12-30 冻结新规则。旧探索 {book.legacyExploratory} 条和已使用的留出 {book.legacyUsed}{' '}
            条均转入探索，不计入新的 {book.required} 条。旧版成绩不变。
          </p>
        </div>
        <div>
          <h4>低换手反转 · 单独的观察账户</h4>
          <p>
            {today.lowTurnoverDays > 0
              ? 'v2 在 01-22 通过后，单独观察至第 ' +
                today.lowTurnoverDays +
                ' 个交易日。计入观察首日，不计入放量延续样本。'
              : '截至所选日，v2 尚未进入观察账户。'}
            当前使用的仍是 v1。
          </p>
        </div>
      </div>
      <p>
        只展示近 30 个自然日的合成进度。未调用模型，未增加真实前瞻天数。本例与 B 队六例复算分别记录。
      </p>
    </section>
  )
}
