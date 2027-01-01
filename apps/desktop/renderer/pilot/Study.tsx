import { lazy, Suspense, useId, useLayoutEffect, useRef, useState } from 'react'
import { BadgeCheck, LockKeyhole } from 'lucide-react'
import type { PilotResearch } from '@stock/contracts'
import { Row, Segmented, Sheet } from '@stock/ui'
import type { TrialProps } from './ImpactReview'
import { count, points, price, rate, stamp } from './formatting'
import './study.css'

type StudyData = PilotResearch['study']
type StudyProps = { study: StudyData }

function Returns({ study }: StudyProps) {
  const { grossBp, costBp, netBp, benchmarkBp } = study
  const hatch = useId()
  // The server supplies every amount. Project them onto a single axis, including zero.
  const min = Math.min(0, netBp, grossBp, benchmarkBp)
  const max = Math.max(0, netBp, grossBp, benchmarkBp)
  const y = (bp: number) => 9 + ((max - bp) * 104) / (max - min || 1)
  const bars = [
    { start: 0, end: grossBp, fill: 'var(--secondary)' },
    { start: grossBp, end: netBp, fill: 'url(#' + hatch + ')' },
    { start: 0, end: netBp, fill: 'var(--text)' },
  ]
  return (
    <figure className="pilot-returns" aria-label="同一尺度的毛收益、成本与净收益">
      <div className="pilot-plot">
        <svg aria-hidden viewBox="0 0 360 120" preserveAspectRatio="none">
          <defs>
            <pattern id={hatch} width="6" height="6" patternUnits="userSpaceOnUse">
              <rect width="6" height="6" fill="var(--tint)" />
              <path d="M-2 2 L2 -2 M0 6 L6 0 M4 8 L8 4" stroke="var(--alert)" strokeWidth="1.4" />
            </pattern>
          </defs>
          <line x1="0" x2="360" y1={y(0)} y2={y(0)} stroke="var(--line)" />
          {bars.map(({ start, end, fill }, i) => (
            <rect
              key={i}
              x={26 + i * 120}
              width="68"
              y={Math.min(y(start), y(end))}
              height={Math.abs(y(start) - y(end))}
              rx="2"
              fill={fill}
            />
          ))}
          <path
            d={`M94 ${y(grossBp)} H146 M214 ${y(netBp)} H266`}
            stroke="var(--secondary)"
            strokeDasharray="2 3"
          />
          <line
            x1="0"
            x2="360"
            y1={y(benchmarkBp)}
            y2={y(benchmarkBp)}
            stroke="var(--focus)"
            strokeWidth="1.45"
          />
        </svg>
        <span className="pilot-benchmark" style={{ top: (y(benchmarkBp) / 120) * 100 + '%' }}>
          基准 <b>{rate(benchmarkBp)}</b>
        </span>
      </div>
      <figcaption>
        <span>
          毛收益 <b>{rate(grossBp)}</b>
        </span>
        <span>
          模拟成本 <b>{costBp} bp</b>
        </span>
        <span>
          净收益 <b>{rate(netBp)}</b>
        </span>
      </figcaption>
    </figure>
  )
}

function Archive({ study }: StudyProps) {
  const states = { failed: '未通过', blocked: '已拦截', waiting: '待验证' }
  return (
    <div className="pilot-split">
      <section className="pilot-facts">
        <h4>
          <LockKeyhole size={15} aria-hidden /> 冻结的研究依据 <small>上海时间</small>
        </h4>
        <dl>
          <dt>假设</dt>
          <dd>{study.hypothesis}</dd>
          <dt>信号</dt>
          <dd>{study.signal}</dd>
          <dt>股票池</dt>
          <dd>{study.universe.join('、')}</dd>
          <dt>基准</dt>
          <dd>{study.benchmark}</dd>
          <dt>失败条件</dt>
          <dd>{study.failureRule}</dd>
          <dt>冻结时间</dt>
          <dd>{stamp(study.frozenAt)}</dd>
          <dt>有效期至</dt>
          <dd>{stamp(study.validUntil)}</dd>
          <dt>数据快照</dt>
          <dd>{study.snapshot}</dd>
          <dt>程序版本</dt>
          <dd>{study.program}</dd>
        </dl>
      </section>
      <section>
        <h4>策略版本与验证结果</h4>
        <ol className="pilot-timeline">
          {study.lineage.map(item => (
            <li key={item.version}>
              <div>
                <b>{item.version}</b>
                <span className="pilot-note">{states[item.status]}</span>
              </div>
              {item.parent && <small>源自 {item.parent}</small>}
              <p>{item.reason}</p>
            </li>
          ))}
        </ol>
      </section>
    </div>
  )
}

function Samples({ study: { samples } }: StudyProps) {
  const [selected, select] = useState(samples[0]!.id)
  const sample = samples.find(s => s.id === selected) ?? samples[0]!
  const detail = useId()
  return (
    <div className="pilot-split pilot-samples">
      <section>
        <h4>
          样本外记录 <small>选择一行查看依据，方向键切换</small>
        </h4>
        <table className="pilot-table" aria-label="逐条样本外记录">
          <thead>
            <tr>
              <th scope="col">编号</th>
              <th scope="col">信号日</th>
              <th scope="col">毛收益</th>
              <th scope="col">净收益</th>
              <th scope="col">基准</th>
            </tr>
          </thead>
          <tbody>
            {samples.map((item, i) => (
              <tr
                key={item.id}
                data-selected={sample.id === item.id}
                onClick={e => {
                  select(item.id)
                  e.currentTarget.querySelector('button')?.focus({ preventScroll: true })
                }}
              >
                <th scope="row">
                  <button
                    type="button"
                    aria-controls={detail}
                    aria-pressed={item.id === sample.id}
                    tabIndex={item.id === sample.id ? 0 : -1}
                    onKeyDown={e => {
                      if (e.nativeEvent.isComposing) return
                      const step = {
                        ArrowLeft: i - 1,
                        ArrowUp: i - 1,
                        ArrowRight: i + 1,
                        ArrowDown: i + 1,
                        Home: 0,
                        End: samples.length - 1,
                      }[e.key]
                      if (step === undefined) return
                      e.preventDefault()
                      const next = Math.min(samples.length - 1, Math.max(0, step))
                      select(samples[next]!.id)
                      e.currentTarget.closest('tbody')?.querySelectorAll('button')[next]?.focus()
                    }}
                  >
                    {item.id}
                  </button>
                </th>
                <td>{item.signalDate}</td>
                <td>{rate(item.grossBp)}</td>
                <td>{rate(item.netBp)}</td>
                <td>{rate(item.benchmarkBp)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section id={detail} className="pilot-sample" aria-live="polite" aria-atomic="true">
        <h4>
          {sample.id} · {sample.symbol}
        </h4>
        <Row name="数据可用（上海）">{stamp(sample.availableAt)}</Row>
        <Row name="毛收益">{rate(sample.grossBp)}</Row>
        <Row name="成交量">{count(sample.volumeShares)} 股</Row>
        <Row name="前五日均量">{count(sample.baseShares)} 股</Row>
        <table className="pilot-table" aria-label={sample.id + ' 模拟进出场价格'}>
          <thead>
            <tr>
              <th>日期</th>
              <th>标的（元）</th>
              <th>基准（元）</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th>入场 {sample.entryDate}</th>
              <td>{price(sample.entryFen)}</td>
              <td>{price(sample.benchmarkEntryFen)}</td>
            </tr>
            <tr>
              <th>退出 {sample.exitDate}</th>
              <td>{price(sample.exitFen)}</td>
              <td>{price(sample.benchmarkExitFen)}</td>
            </tr>
          </tbody>
        </table>
      </section>
    </div>
  )
}

function Costs({ study }: StudyProps) {
  return (
    <div className="pilot-split">
      <section>
        <h4>模拟交易成本</h4>
        {study.costs.map(c => (
          <Row key={c.name} name={c.name}>
            {c.bp} bp
          </Row>
        ))}
        <div className="pilot-total">
          <Row name="合计">{study.costBp} bp</Row>
        </div>
        <p className="pilot-hint">100 bp 为 1 个百分点。模拟交易成本与模型费用分别记录。</p>
      </section>
      <section>
        <h4>成本变化对净收益的影响</h4>
        <table className="pilot-table" aria-label="成本敏感度">
          <thead>
            <tr>
              <th>成本</th>
              <th>净收益</th>
              <th>较基准（百分点）</th>
            </tr>
          </thead>
          <tbody>
            {study.sensitivity.map(row => (
              <tr key={row.costBp} data-selected={row.costBp === study.costBp}>
                <th scope="row">
                  {row.costBp} bp{row.costBp === study.costBp && ' · 本次'}
                </th>
                <td>{rate(row.netBp)}</td>
                <td>{points(row.excessBp)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  )
}

const sections = [
  ['archive', '封存与版本'],
  ['samples', '样本明细'],
  ['costs', '成本拆解'],
] as const
const BlindReview = lazy(() =>
  import('./BlindReview').catch(() => ({
    default: () => (
      <p className="pilot-empty" role="alert">
        合成样本进度未能载入。请检查本机应用是否完整。
      </p>
    ),
  })),
)

const TiedReview = lazy(() =>
  import('./TiedReview').catch(() => ({
    default: () => (
      <p className="pilot-empty" role="alert">
        同分核对未能载入。请检查安装包。
      </p>
    ),
  })),
)

const YearReview = lazy(() =>
  import('./YearReview').catch(() => ({
    default: () => (
      <p className="pilot-empty" role="alert">
        四表复核未能载入。请检查安装包。
      </p>
    ),
  })),
)

const ImpactReview = lazy(() =>
  import('./ImpactReview').catch(() => ({
    default: ({ close }: { close: () => void }) => (
      <Sheet title="自研工具" onClose={close}>
        <p role="alert">未能载入工具记录。请检查应用是否完整。</p>
      </Sheet>
    ),
  })),
)

export function Study({
  study,
  readOnly,
  impact,
  updateImpact,
}: StudyProps & { readOnly: boolean } & TrialProps) {
  const [section, select] = useState<(typeof sections)[number][0]>('archive')
  const [tool, showTool] = useState(false)
  const [tied, showTied] = useState(false)
  const [year, showYear] = useState(false)
  const [recent, open] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const last = useRef(recent)
  useLayoutEffect(() => {
    if (last.current !== recent) {
      last.current = recent
      trigger.current?.focus({ preventScroll: true })
      trigger.current?.closest('.pilot-scroll')?.scrollTo({ top: 0 })
    }
  }, [recent])
  if (recent && !readOnly)
    return (
      <>
        <div className="pilot-intro">
          <h3>放量延续 v3.3 · 新盲样</h3>
          <button type="button" ref={trigger} className="link blind-switch" onClick={() => open(false)}>
            返回 B 队六例
          </button>
        </div>
        <Suspense fallback={<p role="status">正在核对三十天的样本进度…</p>}>
          <BlindReview />
        </Suspense>
      </>
    )
  return (
    <>
      <div className="pilot-intro">
        <h3>B 队 · {study.strategyId}</h3>
        <span>
          {study.universe.length} 只 · {study.samples.length} 条合成样本等权
        </span>
        <span className="pilot-stamp">
          {study.verified && <BadgeCheck size={16} aria-hidden />}
          {study.verified ? '独立复算一致' : '复算待核'}
        </span>
        {!readOnly && (
          <button type="button" className="link blind-switch" ref={trigger} onClick={() => open(true)}>
            近 30 天 · 查看独立盲样
          </button>
        )}
        {!readOnly && (
          <button
            type="button"
            className="link blind-switch"
            aria-haspopup="dialog"
            onClick={() => showTied(true)}
          >
            同分怎么选
          </button>
        )}
        {!readOnly && (
          <button
            type="button"
            className="link blind-switch"
            aria-haspopup="dialog"
            onClick={() => showYear(true)}
          >
            跨年四表复核
          </button>
        )}
        {!readOnly && (
          <button
            type="button"
            className="link blind-switch"
            aria-haspopup="dialog"
            onClick={() => showTool(true)}
          >
            自研工具{impact.stopped ? ' · 已停用' : ''}
          </button>
        )}
      </div>
      {!readOnly && tied && (
        <Sheet title="同分怎么选" className="tied-sheet" onClose={() => showTied(false)}>
          <Suspense fallback={<p role="status">正在核对并列样本…</p>}>
            <TiedReview />
          </Suspense>
        </Sheet>
      )}
      {!readOnly && year && (
        <Sheet title="跨年四表复核" className="year-sheet" onClose={() => showYear(false)}>
          <Suspense fallback={<p role="status">正在载入本机复核工具…</p>}>
            <YearReview />
          </Suspense>
        </Sheet>
      )}
      {!readOnly && tool && (
        <Suspense
          fallback={
            <Sheet title="自研工具" onClose={() => showTool(false)}>
              正在核对工具记录…
            </Sheet>
          }
        >
          <ImpactReview impact={impact} updateImpact={updateImpact} close={() => showTool(false)} />
        </Suspense>
      )}
      <div className="pilot-outcome">
        <div className="pilot-result">
          <div>扣费后净收益</div>
          <strong>{rate(study.netBp)}</strong>
          <p>
            较基准 <b>{points(study.excessBp)} 个百分点</b>
          </p>
          <p className="pilot-note">
            {study.status === 'failed' && '未通过'} · {study.orderCount} 笔模拟委托
          </p>
        </div>
        <Returns study={study} />
      </div>
      <div className="pilot-sections">
        <Segmented label="实验资料" value={section} onChange={select} options={sections} />
        <span>
          {study.grossBp} − {study.costBp} = {study.netBp} bp　基准 {study.benchmarkBp} bp
        </span>
      </div>
      {section === 'archive' ? (
        <Archive study={study} />
      ) : section === 'samples' ? (
        <Samples study={study} />
      ) : (
        <Costs study={study} />
      )}
    </>
  )
}
