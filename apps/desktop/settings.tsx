import type { LocalMode } from './renderer/local/LocalPanel'
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowRight,
  CircleAlert,
  Check,
  ChevronDown,
  Database,
  HardDrive,
  LineChart,
  LockKeyhole,
  RefreshCw,
  Server,
} from 'lucide-react'
import { ResearchDesk } from './renderer/research/ResearchDesk'
import { SourceReplay } from './renderer/diagnostics/SourceReplay'
import { LoadCheck } from './renderer/load/LoadCheck'
import type {
  LoadSample,
  Batch,
  BatchPeriod,
  Calculation,
  Diagnostic,
  Run,
  ServerInfo,
  TestNotice,
} from '@stock/contracts'
import { IconButton, Row, Segmented, Sheet } from '@stock/ui'
import './settings.css'

const LocalPanel = lazy(() => import('./renderer/local/LocalPanel'))
type Section = 'local' | 'data' | 'quality' | 'server'
type Report = Record<string, unknown>
const sections = [
  ['data', '历史数据'],
  ['local', '本机接入'],
  ['quality', '质量检查'],
  ['server', '后台连接'],
] as const
const number = (n: unknown, digits = 2) =>
  typeof n === 'number' ? n.toLocaleString('zh-CN', { maximumFractionDigits: digits }) : '—'
const labels = {
  fixture: '三日样本',
  stress: '合成负载',
  history: '澄远动力 · 日线',
  minute: '澄远动力 · 分钟',
}
const issue = (e: unknown) => (e instanceof Error ? e.message.replace(/^Error: /, '') : '操作暂时不可用')

function incomplete(data: Report) {
  return Array.isArray(data.gaps) && data.gaps.length > 0
}
const reasons: Record<string, string> = {
  missing_price: '缺少已确认的价格',
  missing_volume: '缺少已确认的成交量',
  insufficient_sessions: '可用交易日不足',
  zero_baseline: '同分钟基准量为零',
}

function ReportView({ data, kind }: { data: Report; kind: Calculation['kind'] }) {
  const load = data.load as Report | undefined
  const resources = data.resources as Report | undefined
  const prices = data.comparable_close_yuan as number[] | undefined
  const dates = data.sessions as string[] | undefined
  return (
    <section className="dc-report" aria-label="复算结果">
      <header>
        {incomplete(data) ? <CircleAlert size={15} /> : <Check size={15} />}
        <strong>{labels[kind]}</strong>
        <span className="spacer" />
        <span className="muted small">计算 {number(resources?.wall_ms, 1)} ms</span>
      </header>
      {incomplete(data) && (
        <div className="warning" role="status">
          样本不完整，已跳过缺失项
          {(data.gaps as Record<string, string>[]).slice(0, 4).map((row, i) => (
            <p key={i}>
              {row.session_date ?? row.session} {reasons[row.reason] ?? row.reason}
            </p>
          ))}
        </div>
      )}
      {load && (
        <Row name="合成输入">
          {number(load.quote_count)} 条报价 · {number(load.history_count)} 条历史
        </Row>
      )}
      {prices && (
        <Row name={kind === 'history' ? '收盘价' : '可比价'}>
          {prices.map(n => number(n)).join(' / ')} 元
        </Row>
      )}
      {data.mean_price_yuan != null && (
        <>
          <Row name="三日均价">{number(data.mean_price_yuan, 4)} 元</Row>
          <Row name="区间收益">{number(data.return_pct, 4)}%</Row>
          <Row name="日收益波动率">{number(data.volatility_pct, 4)}%</Row>
        </>
      )}
      {data.volume_ratio != null && <Row name="10:32 同分钟量比">{number(data.volume_ratio)} 倍</Row>}
      {kind === 'minute' && (
        <Row name="本分钟 / 前 20 日均量">
          {number(data.volume_shares)} / {number(data.mean_volume_shares)} 股
        </Row>
      )}
      {kind === 'stress' && (
        <Row name="上涨 / 持平 / 下跌">
          {number(load?.advancing)} / {number(load?.unchanged)} / {number(load?.declining)}
        </Row>
      )}
      <details>
        <summary>输入与口径</summary>
        <p className="muted">
          {dates?.[0]} 至 {dates?.at(-1)} · 上海时间
          <br />
          {kind === 'minute'
            ? '仅包含截至 10:33 已确认的同一分钟成交量。'
            : (kind === 'history'
                ? '确认收盘价，未提供除权事件。'
                : '人工样本包含每股拆为两股，按最后一天股本折算。') +
              '收益未扣费，波动率使用总体标准差，未年化。'}
        </p>
        <Row name="CPU 时间">{number(resources?.cpu_ms, 1)} ms</Row>
        {typeof resources?.process_peak_rss_bytes === 'number' && (
          <Row name="进程峰值内存">{number(resources.process_peak_rss_bytes / 1048576, 1)} MiB</Row>
        )}
        <div className="dc-digest">批次 {String(data.batch_id)}</div>
        <div className="dc-digest">数据集 {String(data.dataset_id)}</div>
        {load && <div className="dc-digest">压力组 {String(load.sha256)}</div>}
      </details>
    </section>
  )
}

function BatchRow({
  period,
  batch,
  disabled,
  build,
  verify,
}: {
  period: BatchPeriod
  batch: Batch | null
  disabled: boolean
  build: () => void
  verify: () => void
}) {
  const title = period === 'day' ? '日线' : '分钟'
  return (
    <article className="dc-batch">
      <div>
        <div className="dc-line">
          <strong>{title}</strong>
          <span className="muted small">{batch ? number(batch.count) + ' 条' : '尚未生成'}</span>
        </div>
        {batch ? (
          <details>
            <summary>
              {batch.first.slice(0, 10)} 至 {batch.last.slice(0, 10)}
            </summary>
            <div className="dc-digest">批次 {batch.id}</div>
            <div className="dc-digest">SHA-256 {batch.sha256}</div>
          </details>
        ) : (
          <div className="muted small">
            {period === 'day' ? '已确认的交易日收盘值' : '含 20 日同分钟基准'}
          </div>
        )}
      </div>
      <div className="dc-line">
        {batch && (
          <IconButton disabled={disabled} label={'重新核验' + title} onClick={build}>
            <RefreshCw size={14} />
          </IconButton>
        )}
        <button type="button" className="button" disabled={disabled} onClick={batch ? verify : build}>
          {batch ? '复算' : '生成'}
          {title}
        </button>
      </div>
    </article>
  )
}

function Centre({
  initial,
  close,
  code,
  mode,
}: {
  initial: Section
  close: () => void
  code: string
  mode: LocalMode
}) {
  const [tab, select] = useState(initial)
  const [health, update] = useState<ServerInfo | null>(null)
  const [quality, setQuality] = useState<Diagnostic[]>([])
  const [pending, busy] = useState('')
  const [error, fail] = useState('')
  const [tip, inform] = useState('')
  const [address, setAddress] = useState('')
  const [secret, setSecret] = useState('')
  const [remember, persist] = useState(false)
  const [kind, choose] = useState<Calculation['kind']>('fixture')
  const [load, setLoad] = useState<LoadSample | null>(null)
  const [history, logs] = useState<Run[]>([])
  const [result, show] = useState<Report | null>(null)
  const [isChild, child] = useState(true)
  const [research, openResearch] = useState(false)
  const report = useRef<HTMLDivElement>(null)

  async function perform(name: string, job: () => Promise<void>) {
    if (pending) return
    busy(name)
    fail('')
    inform('')
    try {
      await job()
    } catch (e) {
      fail(issue(e))
    } finally {
      busy('')
    }
  }
  async function refresh() {
    const state = await window.guanchao.status()
    update(state)
    if (state.location === 'remote') setAddress(state.origin)
    setQuality(await window.guanchao.diagnostics())
    logs(await window.guanchao.runs())
  }
  useEffect(() => {
    void perform('正在核对后台', refresh)
    void window.guanchao.initialWindow().then(next => child(!!next))
  }, [])
  useEffect(() => {
    if (result) report.current?.scrollIntoView({ block: 'nearest' })
  }, [result])

  function prepare(period: BatchPeriod) {
    void perform('正在校验并写入离线批次', async () => {
      const selected = period === 'day' ? health?.daily : health?.minutes
      const batch = await window.guanchao.prepare(period, selected?.id)
      await refresh()
      inform((period === 'day' ? '日线' : '分钟') + '版本已确认，共 ' + number(batch.count) + ' 条')
    })
  }
  function calculate(selected: Calculation['kind'], entry?: Batch | null) {
    void perform('正在独立进程中复算', async () => {
      show(null)
      const data = await window.guanchao.verify({ kind: selected, batchId: entry?.id })
      choose(selected)
      show(data)
      logs(await window.guanchao.runs())
      inform(labels[selected] + (incomplete(data) ? '存在缺项' : '已完成'))
    })
  }
  function connect(event: FormEvent) {
    event.preventDefault()
    void perform('正在核对服务身份与协议', async () => {
      const token = secret
      setSecret('')
      await window.guanchao.connect({ url: address.trim(), token, remember })
    })
  }
  const disabled = !!pending
  const local = health?.location === 'local'
  const Icon = local ? HardDrive : Server
  return (
    <Sheet
      title="数据中心"
      className={tab === 'local' ? 'data-centre dc-local' : 'data-centre'}
      onClose={close}
    >
      <div className="dc-tabs">
        <Segmented label="数据中心分区" value={tab} options={sections} onChange={select} />
        <IconButton
          label="刷新后台状态"
          disabled={disabled}
          onClick={() => void perform('正在刷新', refresh)}
        >
          <RefreshCw size={14} />
        </IconButton>
      </div>
      {!health && !disabled && tab !== 'server' && (
        <button type="button" className="button" onClick={() => select('server')}>
          配置后台连接 <ArrowRight size={14} />
        </button>
      )}
      {tab === 'data' && health && (
        <>
          <div className="dc-lead">
            <Database size={16} />
            <h3>离线演示库</h3>
            <span className="spacer" />
            <span>{health.symbols} 只虚构股票</span>
          </div>
          <p className="muted">
            样本截至 2026 年 12 月 29 日。生成后按版本保留，可重复核对。历史文件请用「本机接入」。
          </p>
          <div className="dc-batches">
            {(['day', 'minute'] as const).map(period => {
              const batch = period === 'day' ? health.daily : health.minutes
              return (
                <BatchRow
                  key={period}
                  period={period}
                  batch={batch}
                  disabled={disabled}
                  build={() => prepare(period)}
                  verify={() => calculate(period === 'day' ? 'history' : 'minute', batch)}
                />
              )
            })}
          </div>
          <div className="dc-lead">
            <LineChart size={16} />
            <h3>量化复算</h3>
          </div>
          <p className="muted">
            用三天的价格和成交量核对拆股、收益与量比。压力测试另加 5,000 条报价和 5,000 条历史记录。
          </p>
          <div className="dc-line dc-run">
            <button
              type="button"
              className="button primary"
              onClick={() => calculate('fixture')}
              disabled={disabled}
            >
              复算三日样本
            </button>
            <button
              type="button"
              className="button"
              onClick={() => calculate('stress')}
              disabled={disabled}
            >
              运行压力测试
            </button>
          </div>
          <button
            type="button"
            className="link dc-more"
            // Keep the opener focusable while loading and refreshing. A native
            // disabled button loses focus before the nested sheet can save it.
            aria-disabled={disabled}
            onClick={
              disabled
                ? undefined
                : () =>
                    void perform('正在准备 5,000 条合成报价', async () =>
                      setLoad(await window.guanchao.loadSample()),
                    )
            }
          >
            打开行情负载检查 <ArrowRight size={13} />
          </button>
          <div ref={report}>{result && <ReportView data={result} kind={kind} />}</div>
          {history.length > 0 && (
            <details className="dc-history">
              <summary>最近复算 · {history.length} 次</summary>
              {history.map(run => (
                <button
                  key={run.id}
                  onClick={() => {
                    choose(run.kind)
                    show(run.report)
                    inform('已载入历史结果')
                  }}
                >
                  <span>
                    {labels[run.kind]}
                    {incomplete(run.report) ? ' · 有缺项' : ''}
                  </span>
                  <time dateTime={run.created}>
                    {new Date(run.created).toLocaleString('zh-CN', {
                      timeZone: 'Asia/Shanghai',
                      hour12: false,
                    })}
                  </time>
                </button>
              ))}
              <p className="muted">最近 20 次，上海时间。点击可查看当时的批次、口径和资源记录。</p>
            </details>
          )}
        </>
      )}
      {tab === 'local' &&
        health &&
        (local && !isChild ? (
          <Suspense fallback={<p role="status">正在打开本机工具</p>}>
            <LocalPanel key={health.instance} code={code} initial={mode} />
          </Suspense>
        ) : (
          <p className="muted">
            请在主窗口连接本机后台后使用日线导入与模型核验。文件与模型请求不会转发到独立后台。
          </p>
        ))}
      {tab === 'quality' && health && (
        <>
          <p className="muted">以下为故障回放结果，与看盘页的正常样本分开。</p>
          <SourceReplay key={health.instance} />
          <section aria-label="故障回放" className="dc-quality">
            {quality.map(({ category, title, reason, effect }, i) => (
              <details key={category + title} open={i === 0}>
                <summary>
                  <span>{category}</span>
                  <strong>{title}</strong>
                  <ChevronDown size={15} />
                </summary>
                <p>{reason}</p>
                <p className="muted">{effect}</p>
              </details>
            ))}
          </section>
        </>
      )}
      {tab === 'server' && (
        <>
          {health && (
            <>
              <div className="dc-lead">
                <Icon size={17} />
                <h3>{local ? '本机后台' : '独立后台'}</h3>
                <span className="spacer" />
                <span>{health.busy ? '正在计算' : '已连接'}</span>
              </div>
              {!isChild && health.research !== undefined && (
                <button className="rs-entry" onClick={() => openResearch(true)}>
                  <span>
                    <strong>研究后台</strong>
                    <small>授权、任务、报告和账单 · 离线演练</small>
                  </span>
                  <ArrowRight size={16} />
                </button>
              )}
              {research && <ResearchDesk close={() => openResearch(false)} />}
              <Row name="服务版本">
                {health.version} · 协议 {health.protocol}
              </Row>
              <Row name="服务地址">{health.origin}</Row>
              <Row name="资料库">{health.database.slice(0, 12)}</Row>
              <Row name="当前能力">离线演示 · AI 与交易均关闭</Row>
              {health.localPath && (
                <Row name="数据目录">
                  <span className="dc-digest">{health.localPath}</span>
                </Row>
              )}
              <div className="dc-line dc-run">
                <button
                  className="button"
                  disabled={disabled}
                  onClick={() =>
                    void perform('正在备份并核验文件', async () => {
                      const backed = await window.guanchao.backup()
                      inform(
                        '已备份并核验 ' +
                          backed.batches +
                          ' 个历史批次，保存在' +
                          (local ? '本机' : '服务器') +
                          '数据目录的 ' +
                          backed.folder,
                      )
                    })
                  }
                >
                  创建备份
                </button>
                <span className="small muted">含自选、提醒、研究与行情。恢复副本须重新授权。</span>
              </div>
            </>
          )}
          {isChild ? (
            <p className="muted">请在主窗口管理后台连接。</p>
          ) : (
            <>
              <h3>
                <LockKeyhole size={15} /> 连接独立 Linux 后台
              </h3>
              <p className="muted">
                仅连接你信任的 HTTPS 服务。成功后会关闭副窗并重载主窗口，两端的自选、数据和授权分别保存。
                {health?.research === 'background' &&
                  (local
                    ? '切换将中断本机研究，切回后按有效授权恢复。'
                    : '切换后原服务器会按授权继续，如需停止请先取得回执。')}
              </p>
              <form className="dc-form" onSubmit={connect}>
                <label>
                  服务地址
                  <input
                    type="url"
                    placeholder="https://host.example.org:9218"
                    required
                    value={address}
                    onChange={e => setAddress(e.target.value)}
                    spellCheck={false}
                    autoComplete="off"
                  />
                </label>
                <label>
                  访问密钥
                  <input
                    type="password"
                    value={secret}
                    required
                    minLength={32}
                    maxLength={512}
                    autoComplete="off"
                    placeholder="至少 32 位"
                    onChange={e => setSecret(e.target.value)}
                  />
                </label>
                {health?.canRemember ? (
                  <label className="dc-remember">
                    <input
                      type="checkbox"
                      checked={remember}
                      onChange={e => persist(e.target.checked)}
                    />
                    用系统密钥环保存连接
                  </label>
                ) : (
                  <span className="small muted">密钥环不可用，本次连接在退出后失效。</span>
                )}
                <div className="dc-line dc-run">
                  <button type="submit" className="button primary" disabled={disabled}>
                    验证并连接
                  </button>
                  {!local && (
                    <button
                      type="button"
                      className="button"
                      disabled={disabled}
                      onClick={() =>
                        void perform('正在启动本机后台', () => window.guanchao.connect(null))
                      }
                    >
                      切换到本机
                    </button>
                  )}
                </div>
              </form>
            </>
          )}
        </>
      )}
      {load && (
        <LoadCheck
          quotes={load.quotes}
          history={load.history}
          stress={() => window.guanchao.verify({ kind: 'stress' })}
          onClose={() => {
            setLoad(null)
            void perform('正在刷新复算记录', refresh)
          }}
        />
      )}
      {error && (
        <p className="dc-feedback warning" role="alert">
          {error}
        </p>
      )}
      <div role="status" className={pending || tip ? 'dc-feedback muted' : 'sr-only'}>
        {pending || tip}
      </div>
    </Sheet>
  )
}

function SettingsHost() {
  const [section, select] = useState<Section | null>(null)
  const [code, setCode] = useState('')
  const [mode, setMode] = useState<LocalMode>('day')
  const [notices, display] = useState<TestNotice[]>([])
  useEffect(() => {
    let timer: number | undefined
    const open = (event: Event) => {
      const detail = (event as CustomEvent).detail
      const local = detail === 'local' || detail?.section === 'local'
      setMode(
        local && (detail?.mode === 'files' || detail?.mode === 'income' || detail?.mode === 'probe')
          ? detail.mode
          : 'day',
      )
      setCode(
        local && typeof detail?.code === 'string' && /^\d{6}(?:\.(?:SH|SZ|BJ))?$/.test(detail.code)
          ? detail.code
          : '',
      )
      select(local ? 'local' : document.activeElement?.id === 'settings-backend' ? 'server' : 'data')
    }
    const alert = (event: Event) => {
      const item = (event as CustomEvent<TestNotice>).detail
      display(previous => [...previous.filter(row => row.id !== item.id), item])
      window.clearTimeout(timer)
      timer = window.setTimeout(() => display([]), 5200)
    }
    const clear = () => {
      window.clearTimeout(timer)
      display([])
    }
    window.addEventListener('stock:contextchange', clear)
    window.addEventListener('stock:settings', open)
    window.addEventListener('stock:alert', alert)
    return () => {
      window.removeEventListener('stock:contextchange', clear)
      window.removeEventListener('stock:settings', open)
      window.removeEventListener('stock:alert', alert)
      window.clearTimeout(timer)
    }
  }, [])
  return (
    <>
      {section && (
        <Centre
          initial={section}
          close={() => {
            select(null)
            setCode('')
          }}
          code={code}
          mode={mode}
        />
      )}
      {notices.length > 0 && (
        <div role="status" className="dc-notice">
          测试提醒 · {notices.length} 条
          {notices.slice(-4).map(n => (
            <strong key={n.id}>
              {n.at}　{n.title}
            </strong>
          ))}
          {notices.length > 4 && <span>其余记录可在设置提醒中查看</span>}
        </div>
      )}
    </>
  )
}

createRoot(document.getElementById('settings-root')!).render(<SettingsHost />)
