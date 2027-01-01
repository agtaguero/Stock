import { useState } from 'react'
import { Row, Segmented } from '@stock/ui'
import { arrivals, earnings, type Action, type Arrival, type Evidence } from './earningsReview'
import './cloud-review.css'
import './reservation-review.css'
import './earnings-review.css'

const moments = [
  [105, '原版封存'],
  [115, '收到更正'],
  [120, '先核一项'],
  [128, '两项已齐'],
  [160, '复核截止'],
  [180, '字段撤回'],
] as const
const choices = [
  ['sign', '正常签署'],
  ['skip', '不签更正'],
  ['stop', '采用前撤权'],
] as const
const names = ['收入', '归母净利润', '扣非归母', '经营现金流']
const labels = ['研究答卷', '研究计量', '反方答卷', '反方计量']
const stamp = (n: number | null) => (n === null ? '未齐' : '第 ' + n + ' 秒')
const money = (n: number) => String(n / 1000000)

const ratio = (a: number, b: number) => (b > 0 ? ((100 * a) / b).toFixed(2) + '%' : '—')
const contribution = (q: number[]) => ratio(q[1] - q[2], q[1])
function describe(r: Evidence, t: number) {
  switch (r.issue) {
    case 'unseen':
      return ['尚未开始', '第 100 秒才登记第一组样本。']
    case 'original':
      return [
        t >= 112 ? '已披露更正，仍按原版查看' : '原版 · 前三季减半年',
        t >= 115
          ? '已收到两项更正，尚未确认可用。'
          : t >= 112
            ? '更正刚披露，当前尚未收到。'
            : '按每项各自的报告期与版号复算。',
      ]
    case 'partial':
      return [
        '暂停 · 更正只核完一项',
        '归母利润已核，扣非归母仍在核对。不能拿旧版的另一项拼出单季结论。',
      ]
    case 'withdrawn':
      return ['撤回 · 不再采用', '扣非归母已撤回，停止使用整组结论。原始签署和费用记录保留。']
    case 'stopped':
      return ['未采用 · 权限终止', '签署不能替代采用时的权限。仍单列原签署时间和计量。']
    case 'waiting':
      return [
        r.signed ? '已签更正 · 待公开' : '更正版 · 独立复核中',
        r.signed
          ? '尚未到第 160 秒。'
          : t < 131
            ? '两个字段现已可用。B 队独立登记第二组样本。'
            : '两岗各需自己的答卷和计量。收齐后最快下一秒签署。',
      ]
    case 'missing':
      return ['待查 · 凭证未齐', '无法证明完整复核，不能引用旧版签署，也不能用 D 队的独立复算代签。']
    case 'late':
      return ['待查 · 签署已超时', '最后凭证在第 159 秒齐全。最快第 160 秒签署，已到截止时刻。']
    case 'skipped':
      return ['未采用 · 更正未签署', '即使核完两岗答卷与计量，仍需 A 队经理另行签署。']
    case 'published':
      return [
        r.check?.keep === false ? '更正后 · 假设未通过' : '更正复核完成',
        r.prior && r.quarter && r.check && r.check.regular < 0
          ? '两项利润的差额占归母净利润的比例从 ' +
            contribution(r.prior) +
            ' 升到 ' +
            contribution(r.quarter) +
            '，超过演练上限 20%。'
          : '差额与现金流均按整数分复核。',
      ]
  }
}

function Numbers({ record: r }: { record: Evidence }) {
  const { quarter: q, evidence: e, refs, check } = r
  if (!q || !e || !refs) return null
  return (
    <div className="earn-report">
      <h4>合并口径 · 万元</h4>
      <table>
        <thead>
          <tr>
            <th scope="col">项目</th>
            <th scope="col">半年</th>
            <th scope="col">前三季</th>
            <th scope="col">第三季</th>
          </tr>
        </thead>
        <tbody>
          {names.map((name, i) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td>{money(e[i])}</td>
              <td>
                {money(e[i + 4])}
                {refs[i + 4].endsWith('.2') && <em>更正</em>}
              </td>
              <td>{money(q[i])}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="pilot-hint">
        依据编号按表内顺序排列，点号后是版号。
        <br />
        半年 {refs.slice(0, 4).join(' · ')}　前三季 {refs.slice(4).join(' · ')}
      </p>
      {check && (
        <div className="earn-check">
          <h4>第三季 · 两项须同时通过</h4>
          <Row name="经营现金流 / 收入">
            {money(q[3])} ÷ {money(q[0])} = {ratio(q[3], q[0])}
          </Row>
          <p className="pilot-hint">现金流至少达到收入的 10%。</p>
          <Row name="两项利润相差">{money(check.difference)} 万元</Row>
          <Row name="差额 / 归母净利润">
            {money(check.difference)} ÷ {money(q[1])} = {ratio(check.difference, q[1])}
          </Row>
          <p className="pilot-hint">
            差额占比上限 20%。按整数分比较，显示时才取两位小数。差额不能证明具体来源。
          </p>
        </div>
      )}
    </div>
  )
}

export default function EarningsReview() {
  const [now, move] = useState(160)
  const [stamps, select] = useState<Arrival[]>([140, 140, 140, 158])
  const [action, choose] = useState<Action>('sign')
  const view = earnings(stamps, now, action)
  const [title, detail] = describe(view, now)
  return (
    <section className="day-limits earn-view" aria-label="A 队财报更正">
      <div className="pilot-intro">
        <h3>两项利润分开更正</h3>
        <span>虚构 FUND-X · 2026 第三季</span>
      </div>
      <div className="earn-timeline" aria-label="财报关键时刻" role="group">
        {moments.map(([at, name]) => (
          <button type="button" key={at} aria-pressed={now === at} onClick={() => move(at)}>
            <span>{at} 秒</span>
            {name}
          </button>
        ))}
      </div>
      <label className="hold-track">
        <span className="hold-line">
          <b>复核进度 · {stamp(now)}</b>
          <span>第 160 秒截止</span>
        </span>
        <input
          type="range"
          aria-label="财报回放时刻"
          min="99"
          max="180"
          value={now}
          aria-valuetext={stamp(now)}
          onChange={e => move(Number(e.target.value))}
        />
      </label>
      <div role="status" className="earn-status">
        <strong>{title}</strong>
        <p>{detail}</p>
      </div>
      <div className="earn-panels">
        <Numbers record={view} />
        <div className="day-routes">
          <h4>独立登记与复核</h4>
          <Row name="B 队实验样本">{view.experiments} 组</Row>
          <Row name="原版签署">{view.originalSigned ? '第 105 秒' : '—'}</Row>
          <Row name="更正 · 研究与计量">{stamp(view.research)}</Row>
          <Row name="更正 · 反方与计量">{stamp(view.counter)}</Row>
          <Row name="更正签署">{view.signed === null ? '—' : stamp(view.signed)}</Row>
          <Row name="A 队计量">
            {view.teamBilled} / {view.teamCalls} 次
          </Row>
          <Row name="D 队计量">
            {view.labBilled} / {view.labCalls} 次
          </Row>
          <p className="pilot-hint">
            计量只表示收到用量凭证。B 按完整资料重开样本，保留原版。D 独立复算，不能代签。
          </p>
        </div>
      </div>
      <details className="earn-controls">
        <summary>更改四份凭证到达时间与签署情景</summary>
        <p className="pilot-hint">
          模拟 A 队 OpenAI 复算、DeepSeek 反证和 D
          队通义千问独立复核。仅用本机固定回执，未接入模型或付费服务。
        </p>
        <Segmented label="更正签署情景" value={action} onChange={choose} options={choices} />
        <div className="earn-inputs">
          {labels.map((label, i) => (
            <label className="cloud-field" key={label}>
              {label}
              <select
                value={stamps[i] ?? 'absent'}
                onChange={e => {
                  const value = arrivals[e.currentTarget.selectedIndex]
                  select(all => all.map((s, j) => (i === j ? value : s)))
                }}
              >
                {arrivals.map(t => (
                  <option key={t ?? 'absent'} value={t ?? 'absent'}>
                    {t === null ? '缺少' : stamp(t)}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      </details>
      <p className="pilot-hint">
        合成演练。秒数只描述取证顺序，不代表真实模型耗时。课题未通过不代表经理缺席。未产生目标、委托或通知。
      </p>
    </section>
  )
}
