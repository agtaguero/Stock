import { useState } from 'react'
import { Row, Segmented } from '@stock/ui'
import { timeline } from '../../../../docs/evidence/p2/team-limits.json'
import { grants, reserveDay } from './teamDay'
import './cloud-review.css'
import './reservation-review.css'

const channels = ['OpenAI', 'DeepSeek', '通义千问']
const moments = [
  ['预留完成', '16 项已排入。E 队 10 次用完，另两项没有预留。'],
  ['第三路排队', '总监和 C 队占满两个名额。通义千问仍有余量，D 队反方也要等。'],
  ['总监回执中断', '总监仍占一个名额和 2 格。没有凭证，不能认定未使用。'],
  ['C 队回执到达', 'C 队实际计量 0 格，交接过的 1 次仍计入当天。现在有一个空位。'],
  ['反方接手空位', 'D 队反方已交接。演练子进程在写入后退出。'],
  ['重开并核对', '释放 13 项未交接的预留。总监和 D 队反方仍待核，不重复申请。'],
  ['反方迟来回执', 'D 队反方核销 1 格。重复的计量不再入账，总监仍待核。'],
  ['总监迟来回执', '总监预留 2 格，核销 1 格。两路迟到回执只用来核账，不补写结论。'],
] as const

function positions(ids: number[]) {
  return ids.map(id => (id === 11 ? '总监' : id === 6 ? 'C 队' : 'D 队反方')).join('、') || '无'
}

function Interruption() {
  const [at, move] = useState(2)
  const s = timeline[at]
  const [title, detail] = moments[at]
  return (
    <section aria-label="并发中断复盘" className="day-replay">
      <p className="pilot-hint">
        独立固定样例 · E 队获配 10 次，两窗各余 20 格。三个通道共用 2 个名额。等响应和待核都占用名额。
      </p>
      <label className="hold-track">
        <span className="hold-line">
          <b>第 {at + 1} 步，共 8 步</b>
          <span>{title}</span>
        </span>
        <input
          aria-label="回放进度"
          type="range"
          value={at}
          min={0}
          max={7}
          step={1}
          aria-valuetext={title}
          onChange={e => move(e.currentTarget.valueAsNumber)}
        />
      </label>
      <div className="priority-columns" role="status" aria-atomic="true">
        <div className="priority-summary">
          <span>全机构并发 · 占用</span>
          <strong>{s.slots} / 2 个名额</strong>
          <b>{title}</b>
          <span>{detail}</span>
          <div className="priority-moves">
            <div>
              <span>等响应</span>
              <b>{positions(s.sending)}</b>
            </div>
            <div>
              <span>待核</span>
              <b>{positions(s.unknown)}</b>
            </div>
            <div>
              <span>排队</span>
              <b>{s.queued} 项</b>
            </div>
          </div>
        </div>
        <div className="day-routes">
          <h4>各路用量</h4>
          {channels.map((name, i) => (
            <Row name={name} key={name}>
              占用 {s.pending[i]} 格 · 已核 {s.spent[i]} 格
            </Row>
          ))}
          <h4>当天剩余次数</h4>
          <Row name="机构与三队">
            机构 {s.available[0]} · A {s.available[1]} · B {s.available[2]} · C {s.available[3]}
          </Row>
          <Row name="复核和整理">
            D {s.available[4]} · E {s.available[5]}
          </Row>
        </div>
      </div>
      <div className="day-next">
        <button type="button" className="button" disabled={!at} onClick={() => move(at - 1)}>
          上一步
        </button>
        <button type="button" className="button" disabled={at === 7} onClick={() => move(at + 1)}>
          下一步
        </button>
        <button type="button" className="button" onClick={() => move(0)}>
          回到预留时
        </button>
      </div>
    </section>
  )
}

function WindowLimit({
  name,
  personal,
  value,
  set,
}: {
  name: string
  personal: number
  value: number
  set: (value: number) => void
}) {
  return (
    <label className="hold-track">
      <span className="hold-line">
        <b>{name}</b>
        <span>
          {value + personal + 1} − 个人 {personal} − 外部 1 = {value} 格
        </span>
      </span>
      <input
        aria-label={name + '可用'}
        aria-valuetext={value + ' 格'}
        type="range"
        min={0}
        max={20}
        step={1}
        value={value}
        onChange={e => set(e.currentTarget.valueAsNumber)}
      />
    </label>
  )
}

function Trial() {
  const [grant, allocate] = useState(10)
  const [short, setShort] = useState(20)
  const [week, setWeek] = useState(13)
  const { placed, record: r, extra, standard } = reserveDay(grant, short, week)
  const cloud = extra.filter(x => x === 'cap').length
  const owner = 12 - placed - cloud
  const occupied = r.pending[0] - placed
  const summary = 'E 队排入 ' + placed + ' 项，日次数受限 ' + owner + ' 项，窗口受限 ' + cloud + ' 项'
  return (
    <section aria-label="E 队额度试算">
      <p className="pilot-hint">
        全机构每天 100 次。机构留 10 次，A、B、C 各 15 次，D 队 10 次。E 队从剩下的 35 次中获配，申请 12
        项整理，每项需要 1 次和 1 格 OpenAI 用量。
      </p>
      <div className="priority-columns">
        <div>
          <label className="cloud-field">
            E 队获配
            <select value={grant} onChange={e => allocate(Number(e.currentTarget.value))}>
              {grants.map(v => (
                <option key={v} value={v}>
                  {v ? v + ' 次' : '未分配'} · 机动余 {35 - v} 次
                </option>
              ))}
            </select>
          </label>
          <WindowLimit name="短期" personal={3} value={short} set={setShort} />
          <WindowLimit name="本周" personal={8} value={week} set={setWeek} />
          <div className="day-at-controls" aria-hidden="true">
            E 队排入 {placed} 项 · 余 {r.available[5]} 次
          </div>
          <button
            type="button"
            className="button"
            onClick={() => {
              allocate(10)
              setShort(20)
              setWeek(13)
            }}
          >
            恢复样例
          </button>
        </div>
        <div className="priority-summary" role="status" aria-atomic="true">
          <span>E 队 · 12 项整理</span>
          <strong>排入 {placed} 项</strong>
          <div className="priority-bar" role="img" aria-label={summary}>
            {extra.map((x, i) => (
              <i key={i} data-kind={x === null ? 'new' : x === 'cap' ? 'over' : 'old'} />
            ))}
          </div>
          <div className="priority-key">
            <span>
              <i data-kind="new" />
              已排 {placed}
            </span>
            <span>
              <i data-kind="over" />
              窗口受限 {cloud}
            </span>
            <span>
              <i data-kind="old" />
              {grant ? '次数用完' : '未分配'} {owner}
            </span>
          </div>
          <b>
            两窗取小 {r.capacity} 格，前序占 {occupied} 格
          </b>
          <span>
            本队还剩 {r.available[5]} 次 · 通道还剩 {r.capacity - r.pending[0]} 格
          </span>
          <span>机构机动余 {r.free} 次 · 三队对照仍各 15 次</span>
        </div>
      </div>
      <div className="day-routes">
        <h4>排在整理之前的岗位</h4>
        <div className="day-list">
          {standard.map(t => (
            <Row key={t.name} name={t.name}>
              {channels[t.route]} ·{' '}
              {t.reason ? '窗口不足，需 ' + t.cost + ' 格' : '预留 ' + t.cost + ' 格'}
            </Row>
          ))}
        </div>
        <p className="pilot-hint">
          每项先看团队次数，再看本路短期和本周的余量。拒绝不扣任何一项。把短期从 1 格调到 2
          格，看看总监和 E 队的位置怎样改变。
        </p>
      </div>
    </section>
  )
}

export default function DayLimitsReview() {
  const [mode, switchTo] = useState<'try' | 'loss'>('try')
  return (
    <div className="day-limits">
      <div className="pilot-intro">
        <h3>{mode === 'try' ? 'E 队能用几次？' : '两个名额，三路申请'}</h3>
        <Segmented
          label="团队额度演练"
          value={mode}
          options={[
            ['try', '试算预留'],
            ['loss', '中断复盘'],
          ]}
          onChange={switchTo}
        />
      </div>
      <div hidden={mode !== 'try'}>
        <Trial />
      </div>
      <div hidden={mode !== 'loss'}>
        <Interruption />
      </div>
      <p className="pilot-hint">
        本机合成演练 · 未外发或扣费。格数只用于比较样例，不能折算成真实套餐或金额。
      </p>
    </div>
  )
}
