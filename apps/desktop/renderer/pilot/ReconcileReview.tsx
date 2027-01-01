import { useState } from 'react'
import { Segmented } from '@stock/ui'
import { providers } from './formatting'
import type { Provider } from './cloudReports'
import { progress, normal, recovery, stages, type Stage, type Point } from './reconcileReports'
import './reconcile-review.css'

const choices = (Object.keys(providers) as Provider[]).map(p => [p, providers[p]] as const)
export default function ReconcileReview({
  provider,
  choose,
}: {
  provider: Provider
  choose: (p: Provider) => void
}) {
  const [stage, setStage] = useState<Stage>('tool')
  const [point, setPoint] = useState<Point>('stream')
  const r = recovery(provider, stage, point)
  const clean = normal(provider)
  return (
    <section className="cloud-study reconcile-view" aria-label="重启后的回答与用量">
      <div>
        <h4>重启前，收齐了哪一份？</h4>
        <Segmented label="接管核对服务" options={choices} value={provider} onChange={choose} />
        <div className="recon-stage">
          <Segmented label="退出时的步骤" options={stages} value={stage} onChange={setStage} />
        </div>
        <label className="cloud-field">
          <span>强制退出前的进度</span>
          <select value={point} onChange={e => setPoint(e.currentTarget.value as Point)}>
            {progress.map(([k, name]) => (
              <option key={k} value={k}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <dl className="recon-proofs">
          {r.proof.map(item => (
            <div key={item.name}>
              <dt>{item.name}</dt>
              <dd data-ready={item.early}>{item.text}</dd>
            </div>
          ))}
        </dl>
        <p>
          每次最多预留 2 格，工具实际用 1 格，续问用 2 格。格数来自独立的合成计量凭证，不能用 token
          数换算。
        </p>
        <p>第 120 秒接管，短期额度刚刷新。后补的用量算在原交接窗口，未核销的部分继续占位。</p>
      </div>
      <div className="cloud-recap" role="status" aria-atomic>
        <span>
          {providers[provider]} · {stage === 'tool' ? '工具申请' : '结论续问'} · 合成演练
        </span>
        <strong>{r.title}</strong>
        <p>{r.detail}</p>
        <table aria-label="接管当时和补齐后的累计记录">
          <thead>
            <tr>
              <th scope="col">累计记录</th>
              <th scope="col">接管时</th>
              <th scope="col">补齐后</th>
            </tr>
          </thead>
          <tbody>
            {r.rows.map(row => (
              <tr key={row.name}>
                <th scope="row">{row.name}</th>
                <td>{row.early}</td>
                <td data-change={row.early !== row.late}>{row.late}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          {r.complete ? '六例扣费后 4.2%，低于 5.0% 基准。已确认研究未达标。' : '本次没有采纳结论。'}
          未发出真实请求或订单。
        </p>
      </div>
      <details>
        <summary>对照正常运行的四种顺序与并发提交</summary>
        <p>两轮各只收到第一份凭证时，分别记录仍待核的额度。每种顺序最终都收齐两轮回答与计量。</p>
        <table aria-label="连续运行的四种顺序">
          <thead>
            <tr>
              <th scope="col">先到的两份</th>
              <th scope="col">工具待核</th>
              <th scope="col">续问待核</th>
              <th scope="col">周内已核</th>
            </tr>
          </thead>
          <tbody>
            {clean.map(item => (
              <tr key={item.name}>
                <th scope="row">{item.name}</th>
                <td>{item.first} 格</td>
                <td>{item.second} 格</td>
                <td>{item.end.weekly} 格</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          单独用两条连接同时确认。只提交 {r.compete[0]} 次复算和 {r.compete[1]}{' '}
          次结论。这里只核对本机的提交次数。
        </p>
      </details>
    </section>
  )
}
