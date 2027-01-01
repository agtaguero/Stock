import { useState } from 'react'
import { Segmented } from '@stock/ui'
import { providers } from './formatting'
import type { Provider } from './cloudReports'
import {
  labels,
  inspect,
  scenarios,
  meterOptions,
  total,
  blocked,
  type Case,
  type Order,
} from './httpReports'
import './reconcile-review.css'

const options = (Object.keys(providers) as Provider[]).map(k => [k, providers[k]] as const)
const steps = [
  ['tool', '工具申请'],
  ['verdict', '结论续问'],
] as const
export default function HttpReview({
  provider,
  choose,
}: {
  provider: Provider
  choose: (p: Provider) => void
}) {
  const [stage, change] = useState<'tool' | 'verdict'>('verdict')
  const [id, setCase] = useState<Case>('lost-end')
  const [order, select] = useState<Order>('late')
  const r = inspect(stage, id, order)
  if (!r) return <p role="alert">记录不完整，无法复核。</p>
  return (
    <section className="cloud-study reconcile-view" aria-label="HTTP 中断与重启">
      <div>
        <h4>回答结束了，传输也完成了吗？</h4>
        <Segmented label="回放服务" options={options} value={provider} onChange={choose} />
        <div className="recon-stage">
          <Segmented label="回放步骤" options={steps} value={stage} onChange={change} />
        </div>
        <label className="cloud-field">
          <span>响应情景 · {scenarios.length} 种</span>
          <select value={id} onChange={e => setCase(e.currentTarget.value as Case)}>
            {scenarios.map(k => (
              <option key={k} value={k}>
                {labels[k][0]}
              </option>
            ))}
          </select>
        </label>
        <label className="cloud-field">
          <span>本次计量凭证何时到</span>
          <select value={order} onChange={e => select(e.currentTarget.value as Order)}>
            {meterOptions.map(([k, title]) => (
              <option key={k} value={k}>
                {title}
              </option>
            ))}
          </select>
        </label>
        <p>{r.explain}</p>
        {r.wait !== null && <p>服务提示等 {r.wait} 秒。未安排重试。</p>}
        <p>
          已交接、未核销的请求占 2 格和 1 席。
          {stage === 'verdict'
            ? '续问前已核销一次工具复算，占 1 格。续问用 2 格。'
            : '工具复算核定后用 1 格。'}
        </p>
      </div>
      <div className="cloud-recap" role="status" aria-atomic>
        <span>
          {providers[provider]} · {r.label} · 离线回放
        </span>
        <strong>{r.heading}</strong>
        <p>{r.why}</p>
        <table aria-label="HTTP 交接后累计记录">
          <thead>
            <tr>
              <th scope="col">本次累计</th>
              <th scope="col">接管时</th>
              <th scope="col">核销后</th>
            </tr>
          </thead>
          <tbody>
            {r.rows.map(row => (
              <tr key={row.label}>
                <th scope="row">{row.label}</th>
                <td>{row.at}</td>
                <td data-change={row.at !== row.end}>{row.end}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          重复计量凭证只记一次。{r.ready ? '回答已完整收到。' : '只保留已核对的记录。'}
          未连接云端、调用本机模型或发出订单。
        </p>
      </div>
      <details>
        <summary>查看 {total} 组固定回放的核对方法</summary>
        <p>
          三种服务协议各核对两个步骤、三种计量顺序。此情景共 {r.cases} 组，有 {r.applied}{' '}
          组允许采用这一步的答卷。另有 {blocked} 项在交接前被拦下。各路结果逐项一致后才共用显示记录。
        </p>
        <p>
          均使用虚构资料，不能据此推断实际服务的权限、费用、可用性或响应速度。计量格数不对应真实价格。
        </p>
      </details>
    </section>
  )
}
