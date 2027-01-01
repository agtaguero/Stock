import { useState, type Dispatch, type SetStateAction } from 'react'
import { Ban, Play, FlaskConical } from 'lucide-react'
import { Segmented, Sheet } from '@stock/ui'
import record from '../../../../docs/evidence/p2/impact.json'
import { points, rate, price } from './formatting'
import { advance, type ImpactTrial, type Intent } from './impact'
import LimitsReview from './LimitsReview'
import './impact.css'

export interface TrialProps {
  impact: ImpactTrial
  updateImpact: Dispatch<SetStateAction<ImpactTrial>>
}

const stages = [
  ['old', '12-28', '旧估算器'],
  ['first', '12-29', '第一版'],
  ['fixed', '01-04', '修订版'],
  ['independent', '01-12', 'D 队重做'],
] as const
const panels = [
  ['story', '误差与版本'],
  ['tests', '代码与测试'],
  ['records', '逐笔复核'],
  ['trial', '用途与停用'],
  ['limits', '运行限制'],
] as const

function Story() {
  const { means, first, fixed, stop } = record
  return (
    <>
      <figure aria-label="估算减实际成本，单位为百分点" className="impact-chart">
        <figcaption>
          估算减实际成本 <span>单位为百分点 · 六笔等权 · 实际均值 {rate(means.actual)}</span>
        </figcaption>
        <div className="impact-bars">
          <span className="impact-zero">0</span>
          <span className="impact-guide">−0.25</span>
          {stages.map(([k, date, name]) => {
            const error = means[k] - means.actual
            return (
              <div key={k}>
                <div className="impact-plot" style={{ height: (-error / 60) * 100 + '%' }}>
                  <b>{points(error)}</b>
                </div>
                <div className="impact-caption">
                  {name}
                  <small>{date}</small>
                </div>
              </div>
            )
          })}
        </div>
      </figure>
      <section className="impact-grid">
        <article>
          <h3>12-30 · 两项失败</h3>
          <b>{first} / 14</b>
          <p>停牌当日无量，旧逻辑会除以零。T05 小盘样本实际成本 1.00%，初版估为 0.60%，少估四成。</p>
        </article>
        <article>
          <h3>01-04 · 先判状态</h3>
          <b>{fixed} / 14</b>
          <p>
            停牌时不出数字。另给小盘样本加 34 个基点。修订版估算均值 {rate(means.fixed)}，逐笔偏差在 20
            个基点内。
          </p>
        </article>
        <article>
          <h3>01-12 · 独立复跑</h3>
          <b>{rate(means.independent)}</b>
          <p>
            按 B 的原式复算六笔都一致。D 另设小盘调整为 38 个基点，均值与 B 相差{' '}
            {points(means.independent - means.fixed)} 个百分点。
          </p>
        </article>
      </section>
      <p>
        01-15 起只给研究和试算使用。01-22 的演练记录含 {stop.complete}{' '}
        次完成，均为重复的流程检查。六笔虚构成交独立于 B 队封存实验，不能据此更改成绩或推断策略有效。
      </p>
    </>
  )
}

const messages: Record<string, string> = {
  division: '除以零',
  halted: '停牌',
  empty: '无量',
  invalid: '输入无效',
  limit: '触及限价',
  capacity: '超出容量',
}
function format(v: { impact: number | null; reason: string }) {
  return v.impact === null ? (messages[v.reason] ?? '未知') : rate(v.impact)
}
function Checks() {
  return (
    <>
      <h3>1.1 · 固定计算片段</h3>
      <p>
        估算时只取此前可见的虚构数量、分钟量、半价差和状态。已排除停牌、价格限制与无效输入，参与率超过
        20% 不试算。
      </p>
      <pre>
        <code>
          {
            'extra = 34 if small else 0\nimpact_bp = half_spread + extra + (400 * size + minute_volume - 1) // minute_volume'
          }
        </code>
      </pre>
      <p>
        用基点向上取整，100 个基点等于 1
        个百分点。表中金额比例按百分数显示。失败版的除零只重放原因，不执行错误运算。
      </p>
      <table aria-label="两版十四项检查">
        <thead>
          <tr>
            <th>检查项</th>
            <th>1.0</th>
            <th>1.1</th>
            <th>期望</th>
          </tr>
        </thead>
        <tbody>
          {record.cases.map(t => (
            <tr key={t.title}>
              <th scope="row">{t.title}</th>
              <td>
                {!t['1.0'].passed && <strong>失败 · </strong>}
                {format(t['1.0'])}
              </td>
              <td>{format(t['1.1'])}</td>
              <td>{format(t.expected)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}
function Rows() {
  const [i, choose] = useState(4)
  const r = record.rows[i]
  return (
    <>
      <h3>独立复算 · 6 笔均相符</h3>
      <p>
        实际成本按模拟成交相对委托生效时的价格计算。买入用成交价减起点，卖出用起点减成交价，再除以起点。两边都不含税费。这六笔只用于验证估算器。
      </p>
      <div className="impact-row-pick" role="group" aria-label="模拟成交">
        {record.rows.map((row, index) => (
          <button
            type="button"
            className="button"
            key={row.code}
            aria-pressed={i === index}
            onClick={() => choose(index)}
          >
            {row.code}
          </button>
        ))}
      </div>
      <div role="status" aria-atomic className="impact-sample">
        <b>
          {r.code} · {r.view.small ? '小盘' : '普通'} · 模拟{r.side === 1 ? '买入' : '卖出'}{' '}
          {r.view.size} 股
        </b>
        <p>
          起点 {price(r.arrival_fen)} 元，成交 {price(r.fill_fen)} 元。此前分钟量 {r.view.minute_volume}{' '}
          股，半价差 {r.view.half_spread} 个基点。
        </p>
        <table aria-label="实际与估算">
          <thead>
            <tr>
              <th>方法</th>
              <th>成本</th>
              <th>差值（百分点）</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th>实际</th>
              <td>{rate(r.actual)}</td>
              <td>基准</td>
            </tr>
            {stages.map(([k, , name]) => (
              <tr key={k}>
                <th scope="row">{name}</th>
                <td>{rate(r[k])}</td>
                <td>{points(r[k] - r.actual)}</td>
              </tr>
            ))}
            <tr>
              <th>按 B 原式复算</th>
              <td>{rate(r.replay)}</td>
              <td>{points(r.replay - r.actual)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </>
  )
}

const uses = { research: '研究', trial: '试算' } as const
function Permission({ impact, updateImpact }: TrialProps) {
  const [selected, select] = useState(impact.pending?.index ?? impact.completed?.index ?? 4)
  const { pending, completed, stopped, cancelled, count } = impact
  const submit = (action: Intent) => updateImpact(previous => advance(previous, action))
  return (
    <>
      <div className="impact-grid">
        <article>
          <h3>只读</h3>
          <p>六份合成记录。读取此前的分钟量、半价差、停牌和限价信息。模拟成交价只用于事后核验。</p>
        </article>
        <article>
          <h3>可写</h3>
          <p>只在本次演练生成估算。没有应用、账户、委托、风控或封存成绩写入权限。</p>
        </article>
        <article>
          <h3>本机成本</h3>
          <p>每次读取一笔固定输入，最多 64 次。外发 0 次，付费 0 元。未开沙箱，不运行提交的代码。</p>
        </article>
      </div>
      <section className="impact-sample" aria-label="本次使用范围">
        <h3>{stopped ? '已停用 · 1.1' : '只开放研究与试算 · 1.1'}</h3>
        <div className="impact-actions">
          <label>
            样本{' '}
            <select
              disabled={!!pending || stopped}
              value={selected}
              onChange={e => select(Number(e.target.value))}
            >
              {record.rows.map((r, i) => (
                <option key={r.code} value={i}>
                  {r.code}
                </option>
              ))}
            </select>
          </label>
          {(['research', 'trial'] as const).map(purpose => (
            <button
              type="button"
              key={purpose}
              className="button"
              disabled={!!pending || stopped || count >= 64}
              onClick={() => submit({ kind: 'queue', index: selected, purpose })}
            >
              {uses[purpose]}排队
            </button>
          ))}
          <button
            type="button"
            className="button primary"
            disabled={!pending || stopped}
            onClick={() => pending && submit({ kind: 'run', sequence: pending.sequence })}
          >
            <Play size={14} aria-hidden />
            运行本笔
          </button>
        </div>
        <div role="status" aria-atomic className="impact-state">
          {stopped
            ? (cancelled ? '已撤销等待中的第 ' + cancelled + ' 笔。' : '估算结果已清除。') +
              '本次演练已停用，无法继续申请。'
            : pending
              ? '第 ' +
                pending.sequence +
                ' 笔 · ' +
                record.rows[pending.index].code +
                ' · ' +
                uses[pending.purpose] +
                '待执行'
              : completed
                ? '第 ' +
                  completed.sequence +
                  ' 笔 · ' +
                  record.rows[completed.index].code +
                  ' · ' +
                  uses[completed.purpose] +
                  '完成 · 估算 ' +
                  rate(completed.estimate)
                : '先选择一笔排队，然后运行或停用。'}
        </div>
        <p>
          本次已排 {count} / 64
          笔。停用会取消待执行任务并清除本次估算，切换分区后仍停用。关闭「投研演练」后才重置。历史复核始终可读。
        </p>
        <button
          type="button"
          className="button"
          disabled={stopped}
          onClick={() => submit({ kind: 'stop' })}
        >
          <Ban size={15} aria-hidden />
          停用本次工具
        </button>
      </section>
    </>
  )
}

export default function ImpactReview({
  impact,
  updateImpact,
  close,
}: TrialProps & { close: () => void }) {
  const [panel, show] = useState<(typeof panels)[number][0]>('story')
  return (
    <Sheet title="自研工具 · 成交冲击估算" className="impact-sheet" onClose={close}>
      <header className="impact-heading">
        <FlaskConical size={16} aria-hidden />
        <b>B 队提议 · 1.1</b>
        <span>演练日期 2027-01-22 · 虚构样例</span>
        <strong>{impact.stopped ? '本次已停用' : '仅研究和试算'}</strong>
      </header>
      <Segmented
        className="impact-switch"
        label="工具档案"
        value={panel}
        onChange={show}
        options={panels}
      />
      {panel === 'story' ? (
        <Story />
      ) : panel === 'tests' ? (
        <Checks />
      ) : panel === 'records' ? (
        <Rows />
      ) : panel === 'limits' ? (
        <LimitsReview stopped={impact.stopped} />
      ) : (
        <Permission impact={impact} updateImpact={updateImpact} />
      )}
    </Sheet>
  )
}
