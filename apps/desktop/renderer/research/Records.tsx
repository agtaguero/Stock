import { ArrowRight, Check, CircleDot, Clock3, CopyCheck, FileText, ListChecks } from 'lucide-react'
import { useState } from 'react'
import { Row } from '@stock/ui'
import type { ResearchJob, ResearchReport, ResearchStatus } from '@stock/contracts'
import { clock, dateTime, nextStep, yuan, phases, scenarios, type Area } from './model'

const stages = {
  queued: '已排队',
  reserved: '已预留',
  sent: '核验中',
  recovered: '回执已核对',
  unknown: '回执待核',
  waiting: '等待重试',
  done: '已封存',
  cancelled: '已取消',
  blocked: '额度不足',
  rejected: '证据不符',
}
const chargeNames = {
  reserved: '预留',
  sent: '在途',
  unknown: '待核',
  settled: '已结算',
  released: '已释放',
}

function Empty({ text }: { text: string }) {
  return (
    <div className="rs-empty">
      <FileText size={24} />
      <strong>{text}</strong>
    </div>
  )
}

function Job({ job, data, open }: { job: ResearchJob; data: ResearchStatus; open: () => void }) {
  const charge = data.charges.find(c => c.request === job.request)
  const done = job.stage === 'done'
  return (
    <article className="rs-job" data-stage={job.stage}>
      <div className="rs-icon">{done ? <Check size={18} /> : <Clock3 size={18} />}</div>
      <div>
        <div className="rs-line">
          <strong>{job.kind === 'initial' ? '核对三季报原值' : '复查更正公告'}</strong>
          <b>{stages[job.stage]}</b>
        </div>
        <p>
          青禾制造 · {job.topic} · 依据截至 {dateTime(job.cutoff)}
        </p>
        <small>
          任务 {job.id} · 已尝试 {job.attempts} 次 · 本地财报复算 v1
          {charge && (
            <>
              {' · '}
              {chargeNames[charge.stage]} {yuan(charge.actualFen ?? charge.reservedFen)} ·{' '}
              {clock(charge.updated)} 更新
            </>
          )}
        </small>
      </div>
      {job.report && (
        <button className="link" onClick={open}>
          看报告 <ArrowRight size={14} />
        </button>
      )}
    </article>
  )
}

export function Queue({ data, show }: { data: ResearchStatus; show: (a: Area) => void }) {
  const { plan: p } = data
  const counts = [
    ['收到公告', p.delivered + ' / 4'],
    ['课题', p.jobs.filter(j => j.kind === 'initial').length],
    ['复查', p.jobs.filter(j => j.kind === 'review').length],
    ['已封存', p.jobs.filter(j => j.report).length],
  ]
  return (
    <section>
      <div className="rs-counts">
        {counts.map(([name, value]) => (
          <div key={name}>
            <small>{name}</small>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      <div className="rs-subhead">
        <h3>A 队 · 基本面与产业</h3>
        <span>{scenarios[p.options.scenario ?? 'normal']}</span>
      </div>
      {p.jobs.length ? (
        p.jobs.map(j => <Job key={j.id} data={data} job={j} open={() => show('reports')} />)
      ) : (
        <Empty text={p.phase === 'running' ? '等待首份公告' : '还没有研究任务'} />
      )}
      <div className="rs-next">
        <ListChecks size={17} />
        <div>
          <strong>{nextStep(p)}</strong>
          <p>
            {' '}
            {p.phase === 'running' &&
              (p.options.permissions.background ? '已授权关窗继续。' : '关窗后暂停。')}
            暂停保留进度，停止取消尚未完成的任务。研究不改写看盘回放。
          </p>
        </div>
      </div>
      <div className="rs-meta">
        <Row name="最后心跳">
          {dateTime(data.heartbeat)} · {data.location === 'local' ? '本机' : '独立 Linux'} ·{' '}
          {data.database.slice(0, 8)}
        </Row>
        <Row name="有效期">
          {p.started && p.expires
            ? dateTime(p.started) + ' 至 ' + dateTime(p.expires) + '（上海时间）'
            : '尚未开始'}
        </Row>
        <Row name="资源">单队串行 · 仅内置工具 · 外部请求 {data.requests} 次</Row>
        <Row name="本月模拟已结算">
          {yuan(data.balance.settledFen)}{' '}
          <button className="link" onClick={() => show('billing')}>
            核对账单 <ArrowRight size={13} />
          </button>
        </Row>
      </div>
    </section>
  )
}

function Record({ report: r }: { report: ResearchReport }) {
  return (
    <article className="rs-report">
      <div className="rs-line">
        <strong>
          <CopyCheck size={16} /> {r.replaces ? '更正复查' : '原始报告'} · v{r.revision}
        </strong>
        <small>{dateTime(r.available)} 可用</small>
      </div>
      <h3>{r.conclusion}</h3>
      <p>{r.challenge}</p>
      <div className="rs-follow">
        <CircleDot size={14} />
        {r.followUp}
      </div>
      <details className="rs-details">
        <summary>核对证据与时点</summary>
        <Row name="本地依据">
          {r.symbol} · {r.period} · {r.field}
        </Row>
        <Row name="计算原值">
          {r.valueFen.toLocaleString('zh-CN')} {r.unit}
        </Row>
        <Row name="披露 / 取得">
          {dateTime(r.published)} / {dateTime(r.acquired)}
        </Row>
        <Row name="校验可用 / 截止">
          {dateTime(r.available)} / {dateTime(r.cutoff)}
        </Row>
        <Row name="来源">{r.eventId}</Row>
        {r.replaces && <Row name="更正了">{r.replaces}</Row>}
        <Row name="核验">
          {r.tool} · {r.model}
        </Row>
        <Row name="后台封存">{dateTime(r.confirmed)} · 上海时间</Row>
      </details>
    </article>
  )
}

export function Reports({ data }: { data: ResearchStatus }) {
  const [old, select] = useState<ResearchStatus | null>(null)
  const [error, fail] = useState(false)
  const [loading, busy] = useState(false)
  const p = old?.plan ?? data.plan
  const reports = p.jobs.flatMap(j => (j.report ? [j.report] : []))
  async function view(plan: number) {
    fail(false)
    if (plan === data.plan.id) return select(null)
    busy(true)
    try {
      const result = await window.guanchao.research({ plan })
      if (
        result.database !== data.database ||
        result.location !== data.location ||
        result.plan.id !== plan
      )
        throw new Error()
      select(result)
    } catch {
      fail(true)
    } finally {
      busy(false)
    }
  }
  return (
    <section>
      <div className="rs-subhead">
        <h3>青禾制造 · 归母净利润</h3>
        {data.previous.length > 0 && (
          <select
            aria-label="查看历史报告"
            disabled={loading}
            value={p.id}
            onChange={e => void view(Number(e.target.value))}
          >
            <option value={data.plan.id}>本次计划 #{data.plan.id}</option>
            {data.previous.map(id => (
              <option key={id} value={id}>
                历史计划 #{id}
              </option>
            ))}
          </select>
        )}
      </div>
      {error && <p role="alert">未能读取历史报告，请重试。</p>}
      <p className="rs-muted">
        计划 #{p.id} · {phases[p.phase]} · {old ? '只读历史 · ' : ''}
        虚构财报，只展示当时可用的证据。未调用真实模型。
      </p>
      {reports.length ? (
        reports.map(r => <Record key={r.eventId} report={r} />)
      ) : (
        <Empty text="报告通过证据核验后会出现在这里" />
      )}
    </section>
  )
}

export function Billing({ data }: { data: ResearchStatus }) {
  const { balance: b, charges } = data
  return (
    <section>
      <div className="rs-subhead">
        <h3>模拟月账单 · {b.month}</h3>
        <span>人民币 · 上海时间</span>
      </div>
      <div className="rs-balance">
        <div>
          <small>模拟可用 / 月上限</small>
          <strong>
            {yuan(b.remainingFen)} <em>/ {yuan(b.capFen)}</em>
          </strong>
        </div>
        <div>
          <small>实际新增支出</small>
          <strong>{yuan(data.expenseFen)}</strong>
        </div>
      </div>
      <div className="rs-counts">
        {(
          [
            ['已预留', b.reservedFen],
            ['在途', b.sentFen],
            ['待核', b.unknownFen],
            ['已结算', b.settledFen],
          ] as const
        ).map(([name, value]) => (
          <div key={name}>
            <small>{name}</small>
            <strong>{yuan(value)}</strong>
          </div>
        ))}
      </div>
      <p className="rs-muted">
        上限按当前设置计算，已结算含本月其他演练。待核跨月占用，不重复预留。个人订阅余量未知，额外点数和真实付费均关闭。
      </p>
      {b.frozen && <p className="rs-advice">超出预留 {yuan(b.excessFen)}，新增模拟付费已冻结。</p>}
      <div className="rs-subhead">
        <h3>本次请求与历史待核</h3>
        <span>{charges.length} 笔 · 模拟</span>
      </div>
      {charges.length ? (
        charges.map(c => (
          <details className="rs-charge" key={c.request}>
            <summary>
              <span>{c.job}</span>
              <span>{chargeNames[c.stage]}</span>
              <strong>{yuan(c.actualFen ?? (c.stage === 'released' ? 0 : c.reservedFen))}</strong>
            </summary>
            <Row name="请求号">{c.request}</Row>
            <Row name="归属月份">
              {c.month} · 更新于 {dateTime(c.updated)}
            </Row>
            <Row name="预留 / 结算">
              {yuan(c.reservedFen)} / {c.actualFen === null ? '—' : yuan(c.actualFen)}
            </Row>
          </details>
        ))
      ) : (
        <Empty text="暂无模拟请求" />
      )}
    </section>
  )
}

export function Logs({ data }: { data: ResearchStatus }) {
  return (
    <section>
      <div className="rs-subhead">
        <h3>计划 #{data.plan.id} · 操作与任务日志</h3>
        <span>最近 100 条 · 上海时间</span>
      </div>
      {data.history.length ? (
        <ol className="rs-log">
          {data.history.map((row, i) => (
            <li key={row.time + '-' + i}>
              <time dateTime={row.time} title={dateTime(row.time)}>
                {clock(row.time)}
              </time>
              <div>
                <p>{row.text}</p>
                {row.operation && <small>操作号 {row.operation}</small>}
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <Empty text="还没有操作记录" />
      )}
    </section>
  )
}
