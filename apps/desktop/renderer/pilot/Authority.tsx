import { lazy, Suspense, useState } from 'react'
import { Clock3, PauseCircle, ShieldCheck } from 'lucide-react'
import { count, rate } from './formatting'
import { day, examples, names, remaining, selection, stages, type Example } from './directorCases'
import './authority.css'

const DeadlineReview = lazy(() =>
  import('./DeadlineReview').catch(() => ({
    default: () => <p role="alert">签署样例未能载入。请检查本机应用是否完整。</p>,
  })),
)

type Result = NonNullable<ReturnType<typeof selection>['result']>
const keys = Object.keys(examples) as Example[]
const shortcuts = [
  'both_missed',
  'explicit_cash',
  'zero_weight',
  'team_missing',
  'chief_revoked',
] as const

function Percentages({ result }: { result: Result }) {
  return (
    <section className="chief-combined" aria-label="组合的四只虚构股票和现金">
      <h4>
        风控前后 <small>占主模拟账户的比例</small>
      </h4>
      <table aria-label="组合比例">
        <thead>
          <tr>
            <th scope="col">标的</th>
            <th scope="col">合成目标</th>
            <th scope="col">风控后</th>
            <th scope="col">变化</th>
          </tr>
        </thead>
        <tbody>
          {names.map((name, i) => {
            const before = result.before[i]!,
              after = result.after[i]!,
              change = after - before
            return (
              <tr key={name}>
                <th scope="row">{name}</th>
                <td>{rate(before)}</td>
                <td>{rate(after)}</td>
                <td data-moved={!!change}>
                  {change
                    ? (change > 0 ? '+' : '−') + (Math.abs(change) / 100).toFixed(2) + ' pp'
                    : '不变'}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p>本例单股上限 10%，超出部分留作现金。变化按百分点（pp）计算。目标比例不代表实际持仓。</p>
    </section>
  )
}

function Check({ result }: { result: Result }) {
  return (
    <details className="chief-calc">
      <summary>展开计算依据与未成交数量</summary>
      <p>
        把各队预算乘以队内目标，再按标的相加。现金还包括机构预留。只给 A、B、C 三队分配预算，D
        组保留独立实验记录。
      </p>
      <div role="region" aria-label="队内目标和预算" tabIndex={0}>
        <table aria-label="各队完整目标">
          <thead>
            <tr>
              <th scope="col">团队</th>
              <th scope="col">预算</th>
              {names.map(v => (
                <th scope="col" key={v}>
                  {v}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.targets.map((values, i) => (
              <tr key={i}>
                <th scope="row">{'ABC'[i]} 队</th>
                <td>{rate(result.budget[i]!)}</td>
                {values ? (
                  values.map((v, j) => <td key={j}>{rate(v)}</td>)
                ) : (
                  <td colSpan={5}>原有权重为零，跳过目标核验</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        股票丁的合成目标为{' '}
        {result.targets
          .flatMap((r, i) => (r ? [rate(result.budget[i]!) + ' × ' + rate(r[3]!)] : []))
          .join(' ＋ ')}{' '}
        ＝ {rate(result.before[3]!)}。机构预留现金 {rate(result.budget[3]!)}。
      </p>
      <h4>独立算例 · 核对股票甲的未成交部分</h4>
      <p>
        以下固定使用首次配置的 100 万元虚构净资产，不随上面的情景变化。股票甲占 5.50%，参考价 10 元，对应
        5,500 股。减去已持有的 3,000 股，差 {count(remaining.before)} 股。再扣除同版尚未成交的 500 股，剩{' '}
        {count(remaining.net)} 股，重复回报只扣一次。
      </p>
      <p>
        已扣除冻结额的可用现金只有 2 万元时，算上费用和整手限制，最多还容纳{' '}
        {count(remaining.insufficientCash)} 股。旧单正在撤销时暂停计算，等待确认。没有生成委托。
      </p>
    </details>
  )
}

export default function Authority() {
  const [key, pick] = useState<Example>('both_missed')
  const [deadline, switchTo] = useState(false)
  const { lines, detail, result, verdict } = selection(key)
  const Icon = result ? ShieldCheck : PauseCircle
  return (
    <section aria-label="总监复核演练" className="chief-view">
      <div role="group" className="chief-shortcuts" aria-label="复核内容">
        <button type="button" aria-pressed={!deadline} onClick={() => switchTo(false)}>
          团队与预算
        </button>
        <button type="button" aria-pressed={deadline} onClick={() => switchTo(true)}>
          B 队最后一秒
        </button>
      </div>
      {deadline ? (
        <>
          <header className="chief-top">
            <div>
              <h3>两份研究到齐，还赶得上签署吗？</h3>
              <p>答卷、计量分别计时，复核固定用 1 秒。{day} · 上海时间 · 离线演练。</p>
            </div>
          </header>
          <Suspense fallback={<p role="status">正在载入签署样例…</p>}>
            <DeadlineReview />
          </Suspense>
        </>
      ) : (
        <>
          <header className="chief-top">
            <div>
              <h3>没收到新决定，还能沿用旧版吗？</h3>
              <p>虚构主组合 · {day} · 上海时间 · 未连接模型或账户</p>
            </div>
            <label>
              选择情景
              <select value={key} onChange={event => pick(event.currentTarget.value as Example)}>
                {keys.map(k => (
                  <option key={k} value={k}>
                    {examples[k][0]}
                  </option>
                ))}
              </select>
            </label>
          </header>
          <div className="chief-shortcuts" role="group" aria-label="常用情景">
            {shortcuts.map(k => (
              <button type="button" aria-pressed={k === key} key={k} onClick={() => pick(k)}>
                {examples[k][0]}
              </button>
            ))}
          </div>
          <section className="chief-verdict" role="status" aria-atomic data-blocked={!result}>
            <Icon size={21} aria-hidden />
            <div>
              <b>{verdict}</b>
              <p>{detail}</p>
            </div>
          </section>
          <ol className="chief-clock" aria-label="四个核对时点">
            {['冻结资料', '团队截止', '总监截止', '重新核验'].map((s, i) => (
              <li key={s}>
                <Clock3 aria-hidden size={13} />
                {s}
                <b>{stages[i]}</b>
              </li>
            ))}
          </ol>
          <div className="chief-inspect">
            <section aria-label="有效版本">
              <h4>本次采用的记录</h4>
              <dl>
                {lines.map(row => (
                  <div key={row.name} data-source={row.source}>
                    <dt>{row.name}</dt>
                    <dd>{row.text}</dd>
                  </div>
                ))}
              </dl>
              <p>截止前完成封存才算按时。核验前撤权或刚到有效期终点的版本也会停用。</p>
            </section>
            {result ? (
              <Percentages result={result} />
            ) : (
              <section className="chief-suspended" aria-label="本轮没有常规目标">
                <PauseCircle aria-hidden size={23} />
                <h4>本次不生成主组合目标</h4>
                <p>
                  保留既有记录，不把缺报当成清仓、等权或主动维持。已确认事实仍需对账。迟到意见只能留待下一轮复核。
                </p>
              </section>
            )}
          </div>
          {result && <Check key={key} result={result} />}
          <p className="chief-foot">
            这 20 种固定情景共用一套虚构输入。与 B
            队失败实验、通知演练及模拟月报分开，不计算收益或新增真实观察日。
          </p>
        </>
      )}
    </section>
  )
}
