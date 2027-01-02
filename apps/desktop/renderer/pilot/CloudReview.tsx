import { lazy, Suspense, useState } from 'react'
import { Row, Segmented } from '@stock/ui'
import { count, price, providers } from './formatting'
import { ScopeReview } from './ScopeReview'
import { RoutingReview } from './RoutingReview'
import { ReservationReview } from './ReservationReview'
import { toolReports, toolRules } from './toolReports'
import {
  categoryNames,
  costCases,
  costDetails,
  monthly,
  resets,
  restarts,
  scenariosFor,
  wireRules,
  type Mode,
  type Provider,
} from './cloudReports'
import './cloud-review.css'

const TrialReview = lazy(() => import('./TrialReview'))
const MeterReview = lazy(() => import('./MeterReview'))
const AttemptReview = lazy(() => import('./AttemptReview'))
const BenchmarkReview = lazy(() => import('./BenchmarkReview'))
const HttpReview = lazy(() => import('./HttpReview'))
const ReconcileReview = lazy(() => import('./ReconcileReview'))
const BoundaryReview = lazy(() => import('./BoundaryReview'))

const providerOptions = (Object.keys(providers) as Provider[]).map(k => [k, providers[k]] as const)
const stages = (Object.keys(restarts) as (keyof typeof restarts)[]).map(
  k => [k, restarts[k][0]] as const,
)
const categories = Object.keys(categoryNames) as (keyof typeof categoryNames)[]

function ToolStream({ provider, choose }: { provider: Provider; choose: (p: Provider) => void }) {
  const [selected, select] = useState('cut')
  const cases = toolReports(provider)
  const data = cases.find(c => c.key === selected) ?? cases[0]!
  return (
    <section className="cloud-study" aria-label="分段工具调用依据">
      <div>
        <h4>参数收齐，就能执行复算吗？</h4>
        <Segmented label="工具回执服务" options={providerOptions} value={provider} onChange={choose} />
        <label className="cloud-field">
          <span>工具情景 · {cases.length} 种</span>
          <select value={data.key} onChange={ev => select(ev.target.value)}>
            {cases.map(c => (
              <option value={c.key} key={c.key}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <p>{toolRules[provider]}</p>
        <ol className="cloud-steps">
          <li>
            <b>首轮</b>　成本复核申请 · {data.first}
          </li>
          <li>
            <b>本机</b>　{data.toolCalls ? '已独立复算六例' : '未执行只读工具'}
          </li>
          <li>
            <b>续问</b>　结论核验 · {data.answer}
          </li>
        </ol>
      </div>
      <div className="cloud-recap" aria-live="polite" aria-atomic>
        <span>
          {providers[provider]} · {data.label}
        </span>
        <strong>{data.state}</strong>
        <p>{data.detail}</p>
        <Row name="模拟请求">{data.requests} 次</Row>
        <Row name="已核对用量">{data.total}</Row>
        <Row name="待核请求">{data.pending} 次</Row>
        <Row name="只读工具">{data.toolCalls} 次</Row>
        <Row name="重复回执">{data.duplicateReceipts} 次</Row>
        <p>
          {data.verified
            ? 'B-SIX 扣费后 4.2%，低于 5.0% 基准。研究未达标。'
            : '本次结果不进入研究结论。'}
          没有新增委托。
        </p>
      </div>
    </section>
  )
}

function Stream() {
  const [provider, choose] = useState<Provider>('openai')
  const [selected, select] = useState('lostTerminal')
  const [mode, show] = useState<'text' | 'tool' | 'reconcile' | 'http'>('text')
  const cases = scenariosFor(provider)
  const data = cases.find(c => c.key === selected) ?? cases[0]!
  function changeProvider(v: Provider) {
    if (provider !== v) {
      choose(v)
      select(v === 'openai' ? 'lostTerminal' : 'cut')
    }
  }
  return (
    <>
      <div className="cloud-flow-tabs">
        <Segmented
          label="回执范围"
          options={
            [
              ['text', '正文回执'],
              ['tool', '分段工具调用'],
              ['reconcile', '重启核账'],
              ['http', 'HTTP 中断'],
            ] as const
          }
          value={mode}
          onChange={show}
        />
      </div>
      {mode === 'http' ? (
        <Suspense fallback={<p role="status">读取 HTTP 回放…</p>}>
          <HttpReview provider={provider} choose={changeProvider} />
        </Suspense>
      ) : mode === 'reconcile' ? (
        <Suspense fallback={<p role="status">读取重启核账记录…</p>}>
          <ReconcileReview provider={provider} choose={changeProvider} />
        </Suspense>
      ) : mode === 'tool' ? (
        <ToolStream provider={provider} choose={changeProvider} />
      ) : (
        <section className="cloud-study" aria-label="逐段回执依据">
          <div>
            <h4>一段完整的文字，能算完成吗？</h4>
            <Segmented
              label="回执服务"
              options={providerOptions}
              value={provider}
              onChange={changeProvider}
            />
            <label className="cloud-field">
              <span>合成情景 · {cases.length} 种</span>
              <select value={data.key} onChange={ev => select(ev.target.value)}>
                {cases.map(c => (
                  <option value={c.key} key={c.key}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <p>{wireRules[provider]}</p>
          </div>
          <div className="cloud-recap" aria-live="polite" aria-atomic>
            <span>
              {providers[provider]} · {data.label}
            </span>
            <strong>{data.state}</strong>
            <p>{data.description}</p>
            <Row name="模拟请求">{data.requests} 次</Row>
            <Row name="已核对用量">
              {data.tokens === null ? (data.requests ? '待核' : '未发出') : data.tokens + ' tokens'}
            </Row>
            <Row name="待核请求">{data.pending} 次</Row>
            <Row name="只读工具">{data.tools} 次</Row>
            <Row name="重复回执">{data.duplicates} 次</Row>
            <p>
              {data.verified
                ? 'B-SIX 扣费后 4.2%，低于 5.0% 基准。核验通过，研究未达标。'
                : '本次结果不进入研究结论。'}
              没有新增委托。
            </p>
          </div>
        </section>
      )}
    </>
  )
}

function Recovery() {
  const [mode, setMode] = useState<'single' | 'team'>('single')
  return (
    <>
      <div className="cloud-flow-tabs">
        <Segmented
          label="跨月核对范围"
          value={mode}
          onChange={setMode}
          options={[
            ['single', '三笔费用'],
            ['team', '团队交接'],
          ]}
        />
      </div>
      {mode === 'single' ? (
        <SingleRecovery />
      ) : (
        <Suspense fallback={<p role="status">读取跨月交接记录…</p>}>
          <BoundaryReview />
        </Suspense>
      )}
    </>
  )
}

function SingleRecovery() {
  const [phase, select] = useState<keyof typeof restarts>('sent')
  const data = resets[phase]
  const pending = data.awaitingReconciliation
  return (
    <section className="cloud-study" aria-label="跨月重启与恢复">
      <div>
        <h4>从哪个时刻恢复？</h4>
        <Segmented label="中断位置" options={stages} value={phase} onChange={select} />
        <p>12 月 31 日接收三项任务。1 月 1 日重开独立副本，检查相同编号能否再次发出。</p>
        <ol className="cloud-steps">
          <li>
            <b>23:59:50</b>　预留两笔各 2.00 元，套餐新增 0 元
          </li>
          <li>
            <b>23:59:55</b>　{phase === 'reserved' ? '尚未发出，进程已退出' : '已登记三次模拟尝试'}
          </li>
          <li>
            <b>00:00:05</b>　重新打开，{pending.requests} 笔待核，占用 {price(pending.held)} 元
          </li>
        </ol>
        <p>每组独立，上限均为 150 元。这里只核对最后一轮的模拟账务。</p>
      </div>
      <div className="cloud-recap" aria-live="polite" aria-atomic>
        <span>{restarts[phase][0]}中断 · 恢复结果</span>
        <strong>{data.pending ? '仍有 ' + data.pending + ' 笔待核' : '没有待核请求'}</strong>
        <p>{restarts[phase][1]}</p>
        <Row name="12 月已结算">{price(data.decemberSettled)} 元</Row>
        <Row name="1 月已结算">{price(data.januarySettled)} 元</Row>
        <Row name="1 月继续占用">{price(data.januaryHeld)} 元</Row>
        <Row name="1 月可用">{price(data.januaryAvailable)} 元</Row>
        <Row name="拒绝重发">{data.resendRejected} 次</Row>
        <Row name="忽略重复账单">{data.duplicateReceiptsIgnored} 份</Row>
      </div>
    </section>
  )
}

function Usage() {
  const [view, select] = useState<'monthly' | 'attempts' | 'meter' | 'trial'>('monthly')
  return (
    <>
      <div className="cloud-flow-tabs">
        <Segmented
          label="用量复核范围"
          value={view}
          onChange={select}
          options={
            [
              ['monthly', '单次月报'],
              ['attempts', '多次尝试'],
              ['meter', '缓存用量'],
              ['trial', '首批试运行'],
            ] as const
          }
        />
      </div>
      {view === 'monthly' ? (
        <SingleUsage />
      ) : view === 'meter' ? (
        <Suspense fallback={<p role="status">读取缓存用量样例…</p>}>
          <MeterReview />
        </Suspense>
      ) : view === 'trial' ? (
        <Suspense fallback={<p role="status">读取试运行样例…</p>}>
          <TrialReview />
        </Suspense>
      ) : (
        <Suspense fallback={<p role="status">正在打开多次尝试核账…</p>}>
          <AttemptReview />
        </Suspense>
      )}
    </>
  )
}

function SingleUsage() {
  const [phase, select] = useState<'before' | 'after'>('before')
  const report = monthly[phase]
  return (
    <section aria-label="十二项任务用量月报">
      <div className="cloud-study">
        <div>
          <h4>2026 年 12 月 · {report.assigned} 项模拟任务</h4>
          <Segmented
            label="迟到回执"
            value={phase}
            onChange={select}
            options={[
              ['before', '核对前'],
              ['after', '核对后'],
            ]}
          />
          <p>
            模拟月上限 {price(monthly.capFen)} 元，共 {report.attempts}{' '}
            次尝试。另有五项因额度不足未发出。
          </p>
          <dl className="cloud-categories">
            {categories.map(k => (
              <div key={k}>
                <dt>{categoryNames[k]}</dt>
                <dd>{report.counts[k]} 项</dd>
              </div>
            ))}
          </dl>
          <p>
            只有套餐完成的两项计入对照，合计少支出 {price(report.avoidedFen)}{' '}
            元。超限取消和等待都不算节省。
          </p>
        </div>
        <div className="cloud-recap" aria-live="polite" aria-atomic>
          <span>当月模拟账单</span>
          <strong>
            {report.finalFen === null
              ? '待核 ' + report.unresolved + ' 笔'
              : price(report.finalFen) + ' 元'}
          </strong>
          <Row name="已结算">{price(report.settledFen)} 元</Row>
          <Row name="其中失败费用">{price(report.failedFen)} 元</Row>
          <Row name="待核占用">{price(report.heldFen)} 元</Row>
          <Row name="原月可用">{price(report.remainingFen)} 元</Row>
          <Row name="次月仍占用">{price(report.nextMonthHeldFen)} 元</Row>
          <p>
            {phase === 'before'
              ? 'A 取证未通过，费用不明。未收到用量前，不能把预留清零。'
              : '迟到的 0.75 元已记回原月。失败结论不变。七份回执重复提交，月报重算两次，未新增费用。'}
          </p>
        </div>
      </div>
      <details className="cloud-detail">
        <summary>逐项核对任务与费用（元）</summary>
        <ul>
          {report.rows.map(r => (
            <li key={r.job}>
              <b>{r.job}</b>
              <span>{providers[r.service as Provider]}</span>
              <span>{categoryNames[r.category as keyof typeof categoryNames]}</span>
              <span>
                {r.stage === 'not_sent'
                  ? '未发出'
                  : r.actualFen === null
                    ? '占用 ' + price(r.heldFen)
                    : price(r.actualFen)}
              </span>
            </li>
          ))}
        </ul>
      </details>
      <p>研究费用不从模拟账户净值扣减。各页的演练相互独立，不重复相加。</p>
    </section>
  )
}

function Projection() {
  const [id, setId] = useState('3')
  const { estimatedFen, selected, budgetFen, roles, remaining, factor } = costDetails(id)
  return (
    <section className="cloud-study cloud-projection" aria-label="岗位月费试算">
      <div>
        <h4>哪些岗位纳入试算？</h4>
        <label className="cloud-field">
          <span>覆盖情景</span>
          <select value={id} onChange={ev => setId(ev.target.value)}>
            {costCases.map(c => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <ul className="cloud-work">
          {roles.map(r => (
            <li key={r.role} data-included={r.selected}>
              <span>{r.role}</span>
              <small>{r.selected ? '选中' : '原岗位'}</small>
              <b>{count(r.count)} 次</b>
            </li>
          ))}
        </ul>
      </div>
      <div className="cloud-recap" aria-live="polite" aria-atomic>
        <span>预计新增模型费 · 每月</span>
        <strong>{estimatedFen === null ? '单价待核' : price(estimatedFen) + ' 元'}</strong>
        <p>
          按 2026 年 12 月 27 日的设计假设。每月 21 个交易日、9 个休息日，共{' '}
          {count(monthly.estimates.tasks)} 次。
        </p>
        <Row name="选中岗位的月请求">{count(selected)} 次</Row>
        <Row name="假设套餐覆盖">{selected ? factor * 100 + '%' : '未使用'}</Row>
        <Row name="示例月上限">{price(budgetFen)} 元</Row>
        <Row name={remaining === null || remaining >= 0 ? '模拟结余' : '模拟超出'}>
          {remaining === null ? '待核' : price(Math.abs(remaining)) + ' 元'}
        </Row>
        <p>半覆盖按所选岗位费用的 50% 加权。实际额度与报价未知，试算不启用套餐、付费或调度。</p>
      </div>
    </section>
  )
}

export default function CloudReview({ view }: { view: Mode }) {
  return (
    <div className="cloud-review">
      {view === 'benchmark' ? (
        <Suspense fallback={<p role="status">读取同题答卷…</p>}>
          <BenchmarkReview />
        </Suspense>
      ) : view === 'scope' ? (
        <ScopeReview />
      ) : view === 'routing' ? (
        <RoutingReview />
      ) : view === 'holds' ? (
        <ReservationReview />
      ) : view === 'stream' ? (
        <Stream />
      ) : view === 'recovery' ? (
        <Recovery />
      ) : view === 'usage' ? (
        <Usage />
      ) : (
        <Projection />
      )}
      <p className="cloud-isolated">
        {view === 'usage' || view === 'benchmark'
          ? '本机核对 · 本次新增请求 0 次 · 本次新增支出 0 元'
          : '仅读取内置样例 · 实际请求 0 次 · 实际支出 0 元'}{' '}
        · 未转本机模型
      </p>
    </div>
  )
}
