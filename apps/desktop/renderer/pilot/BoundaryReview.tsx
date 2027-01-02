import { useState } from 'react'
import {
  type Choices,
  type Policy,
  type Timing,
  initial,
  inspect,
  policies,
  posts,
  timings,
} from './cloudBoundaries'
import { price } from './formatting'
import './cloud-boundaries.css'

const amounts = [
  ['decFen', '12 月已结'],
  ['heldFen', '1 月预占'],
  ['freeFen', '1 月可用'],
] as const

export default function BoundaryReview() {
  const [times, setTimes] = useState<Choices>(initial)
  const [policy, choose] = useState<Policy>('valid')
  const data = inspect(times, policy)
  if (!data) return <p role="alert">交接记录与本机复算不符，暂停复核。</p>

  function update(index: number, next: Timing) {
    const changed: [Timing, Timing, Timing] = [...times]
    changed[index] = next
    setTimes(changed)
  }

  return (
    <section className="cloud-study boundary-study" aria-label="跨年团队交接">
      <div>
        <h4>账单补齐，回答还能用吗？</h4>
        <p>12 月 31 日三份回答已齐。试着改变续问的计量时刻，看零点重启后哪些资料仍能使用。</p>
        {posts.map(([post, service], index) => (
          <label className="cloud-field" key={post}>
            <span>
              {post} · {service}
            </span>
            <select
              aria-label={post + '计量 · ' + service}
              value={times[index]}
              onChange={ev => update(index, ev.currentTarget.value as Timing)}
            >
              {Object.entries(timings).map(([key, text]) => (
                <option key={key} value={key}>
                  {text}
                </option>
              ))}
            </select>
          </label>
        ))}
        <label className="cloud-field">
          <span>使用时的许可</span>
          <select value={policy} onChange={ev => choose(ev.currentTarget.value as Policy)}>
            {Object.entries(policies).map(([key, text]) => (
              <option key={key} value={key}>
                {text}
              </option>
            ))}
          </select>
        </label>
        <p>
          <b>同是 00:00:00，看提交顺序。</b>先入账，接管时能查到凭证。先接管，事后只补账。
        </p>
      </div>

      <div className="cloud-recap" role="status" aria-atomic>
        <span>1 月 1 日 00:00:02 · 使用核验</span>
        <strong>{data.manager ? 'B 经理可复核' : 'B 经理无法复核'}</strong>
        <dl className="boundary-access">
          {posts.map(([post], i) => (
            <div key={post}>
              <dt>{post}</dt>
              <dd data-blocked={!!data.issues[i]}>
                {data.issues[i] ?? (i === 2 ? '可独立复核' : '已核清')}
              </dd>
            </div>
          ))}
        </dl>
        <p>B 经理需要研究和反证都合格。D 单独复核，不能代签。</p>
        <table aria-label="跨年模拟费用与待核席位">
          <thead>
            <tr>
              <th scope="col">试算（元）</th>
              <th scope="col">接管时</th>
              <th scope="col">第 2 秒</th>
              <th scope="col">第 3 秒</th>
            </tr>
          </thead>
          <tbody>
            {amounts.map(([key, title]) => (
              <tr key={key}>
                <th scope="row">{title}</th>
                {data.snapshots.map((row, i) => (
                  <td key={i} data-change={i > 0 && row[key] !== data.snapshots[i - 1][key]}>
                    {price(row[key])}
                  </td>
                ))}
              </tr>
            ))}
            <tr>
              <th scope="row">待核席位</th>
              {data.snapshots.map((row, i) => (
                <td key={i}>{row.pending} 席</td>
              ))}
            </tr>
          </tbody>
        </table>
        <p>
          {data.released > 0 && '补账释放 ' + price(data.released) + ' 元。'}
          费用记回 12 月，1 月已结 0.00 元。
          {data.remainingHolds > 0 ? '仍有 ' + data.remainingHolds + ' 笔待核。' : '计量已齐。'}
        </p>
      </div>

      <details>
        <summary>核对每岗费用和待核占用</summary>
        <p>
          这组独立试算的月上限为 5.00 元。工具已结 0.50 元。DeepSeek 续问预占 2.00 元，凭证核销 1.20
          元。通义千问续问预占 1.50 元，凭证核销 0.90 元。OpenAI 另计 0 元，缺计量仍占一席。
        </p>
        <p>
          每笔续问占 2 格。接管时待核 {data.snapshots[0].heldUnits} 格，到第 3 秒待核{' '}
          {data.snapshots[2].heldUnits} 格。各通道按原交接窗口核销，重复凭证不多计。格数不用于推算价格。
        </p>
        <p>
          12 月 31 日 B 队模拟交接 4 次，D 队 2 次，次日没有重发。C 队不可用
          GPT。这里只核对材料资格，原六例净收益 420 基点低于基准 500 基点，没有签署或委托。
        </p>
      </details>
    </section>
  )
}
