import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowRight, History, LockKeyhole } from 'lucide-react'
import { Segmented } from '@stock/ui'
import type { TrialRecord, TrialArchive, TrialSample } from '@stock/contracts'
import { useDesktop } from '../../stores/session'
import { Cost, Rules, WhatIf, pp, pct } from './Cost'
import { SampleLink } from './SampleLink'
import './trial.css'

const tabs = [
  ['result', '结果'],
  ['sample', '样本'],
  ['whatif', '试算'],
] as const
type Mode = (typeof tabs)[number][0]
const cohortName = { all: '全部', unseen: '未看过', seen: '已看过', pending: '时间待核' }
type Group = keyof typeof cohortName
const signed = (value: number, digits = 1) =>
  (value > 0 ? '+' : value < 0 ? '−' : '') + Math.abs(value).toFixed(digits)

function Curve({ archive: a }: { archive: TrialArchive }) {
  const uid = useId().replaceAll(':', '')
  const points = a.curve.map(row => (row.netMilli - row.benchmarkMilli) / 1000)
  const scale = Math.max(1, Math.ceil(Math.max(...points.map(Math.abs))))
  const y = (n: number) => 94 - (86 * n) / scale
  const line = points
    .map((value, i) => (i === 0 ? 'M' : 'L') + i * 3 + ' ' + y(value).toFixed(2))
    .join(' ')
  const end = points.at(-1)!
  const cuts = [0, 55, 116, 182, 240]
  return (
    <figure
      className="trial-curve"
      aria-label="2026 年留出段，策略相对同期基准的累计收益差，单位为百分点"
    >
      <figcaption>
        <b>2026 年留出段</b>
        <span>相对基准 · 百分点</span>
        <span className="spacer" />
        <span>截至 12 月 28 日</span>
      </figcaption>
      <div className="curve-band">
        <svg viewBox="0 0 720 188" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            {['up', 'down'].map((key, i) => (
              <linearGradient
                key={key}
                id={uid + key}
                x1="0"
                x2="0"
                y1={i ? '0%' : '100%'}
                y2={i ? '100%' : '0%'}
                gradientUnits="userSpaceOnUse"
              >
                <stop offset="50%" stopColor={'var(--' + key + ')'} stopOpacity=".04" />
                <stop offset="100%" stopColor={'var(--' + key + ')'} stopOpacity=".32" />
              </linearGradient>
            ))}
            <clipPath id={uid + 'positive'}>
              <rect width="720" height="94" />
            </clipPath>
            <clipPath id={uid + 'negative'}>
              <rect y="94" width="720" height="94" />
            </clipPath>
          </defs>
          {cuts.map(n => (
            <path
              key={n}
              d={'M' + n * 3 + ' 0V188'}
              stroke="var(--axis)"
              strokeDasharray="2 3"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {[8, 51, 137, 180].map(n => (
            <path
              key={n}
              d={'M0 ' + n + 'H720'}
              stroke="var(--axis)"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {['up', 'down'].map((key, i) => (
            <g key={key} clipPath={'url(#' + uid + (i ? 'negative' : 'positive') + ')'}>
              <path d={line + 'L720 94H0Z'} fill={'url(#' + uid + key + ')'} />
              <path
                d={line}
                fill="none"
                stroke={'var(--' + key + ')'}
                strokeWidth="1.7"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            </g>
          ))}
          <path d="M0 94H720" stroke="var(--text)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          <path
            d="M719 0V188"
            stroke="var(--moon)"
            strokeWidth="1.5"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <span className="curve-zero">基准</span>
        <span className="curve-max">+{scale}</span>
        <span className="curve-min">−{scale}</span>
        <b
          className={'curve-end ' + (end < 0 ? 'down' : 'up')}
          style={{ top: (y(end) / 188) * 100 + '%' }}
        >
          {signed(end)}
        </b>
      </div>
      <div className="quarters">
        {['一', '二', '三', '四'].map((label, i) => {
          const delta = points[cuts[i + 1]!]! - points[cuts[i]!]!
          return (
            <span key={label}>
              {label}季度 <b className={delta < 0 ? 'down' : 'up'}>{signed(delta)}</b>
            </span>
          )
        })}
      </div>
      <p>
        训练 2023–2024　·　验证 2025　·　留出 2026 年。曲线取自封存演示，季度数值为各段的收益差变动。
      </p>
    </figure>
  )
}

function sampleNote(row: TrialSample) {
  if (row.cohort === 'pending')
    return '12 月 11 日的接触时间早于 12 月 16 日最早可计算时点。已隔离，暂不计入任一组。'
  if (row.id === 'L007')
    return '与 L006 相隔一天，五天持有期重叠四天。已并入 L006，不重复计数，历史汇总待核。'
  if (row.id === 'L006') return 'L007 的持有期与本条重叠，按规则只取首条。独立次数待核。'
  if (row.cohort === 'seen') return '冻结前 B 队已接触结果，保留在封存收益中，不计入独立验证次数。'
  return '未见冻结前接触记录。还需核查重叠、成本和时序，不能直接认定为独立样本。'
}
function describe(row: TrialSample) {
  return row.id + '　' + row.name + ' · ' + row.day + ' · ' + cohortName[row.cohort]
}

function Samples({ archive: a, trial: t }: { archive: TrialArchive; trial: TrialRecord }) {
  const [cohort, group] = useState<Group>('all')
  const [query, find] = useState('')
  const [reverse, invert] = useState(false)
  const [selected, choose] = useState(a.samples[0]?.id ?? '')
  const list = useRef<HTMLDivElement>(null)
  const filters = [
    ['all', '全部 ' + t.heldOut],
    ['unseen', '未看过 ' + t.unseen],
    ['seen', '已看过 ' + t.seen],
    ['pending', '时间待核 ' + t.quarantined],
  ] as const
  const needle = query.trim().toLocaleLowerCase('zh-CN')
  const matches = a.samples.filter(
    r =>
      (cohort === 'all' || r.cohort === cohort) &&
      [r.id, r.name, r.day].some(s => s.toLocaleLowerCase('zh-CN').includes(needle)),
  )
  if (reverse) matches.reverse()
  const picked = matches.find(row => row.id === selected) ?? matches[0]
  const active = picked?.id ?? ''
  const index = picked ? matches.indexOf(picked) : -1
  useEffect(() => {
    if (selected !== active) choose(active)
  }, [active, selected])
  useEffect(() => {
    const container = list.current
    const row = container?.querySelector<HTMLElement>('[aria-selected=true]')
    if (!row || !container) return
    const outer = container.getBoundingClientRect()
    const inner = row.getBoundingClientRect()
    if (inner.top < outer.top) container.scrollTop -= outer.top - inner.top
    if (inner.bottom > outer.bottom) container.scrollTop += inner.bottom - outer.bottom
  }, [active, reverse, query, cohort])
  function move(e: KeyboardEvent<HTMLElement>) {
    if (!picked || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key))
      return
    e.preventDefault()
    e.stopPropagation()
    const ordinal =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? matches.length - 1
          : index + (['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : 1)
    const next = matches[Math.min(matches.length - 1, Math.max(0, ordinal))]!
    choose(next.id)
  }
  const spread = Math.max(1, ...a.samples.map(row => Math.abs(row.grossBp)))
  return (
    <section className="review-samples" aria-label={a.strategy + ' 留出样本'}>
      <div className="sample-tools">
        <Segmented label="样本分组" options={filters} value={cohort} onChange={group} />
        <input
          aria-label="查找样本"
          value={query}
          type="search"
          placeholder="编号、名称、月日"
          maxLength={32}
          onChange={e => find(e.target.value)}
        />
        <button className="link" onClick={() => invert(!reverse)}>
          {reverse ? '日期从新到旧' : '日期从旧到新'}
        </button>
      </div>
      {picked ? (
        <>
          <div className="sample-caption">
            <b>单次毛收益</b>
            <span>
              2026 年信号日　·　{index + 1} / {matches.length}
            </span>
          </div>
          <div
            className="sample-field"
            role="slider"
            tabIndex={0}
            onKeyDown={move}
            aria-label="在当前筛选内浏览样本"
            aria-valuemin={1}
            aria-valuemax={matches.length}
            aria-valuenow={index + 1}
            aria-valuetext={describe(picked)}
          >
            <div className="scatter-zero">0</div>
            {matches.map(row => (
              <span
                key={row.id}
                className={'sample-dot ' + row.cohort + (active === row.id ? ' picked' : '')}
                data-sample={row.id}
                style={{
                  left: (row.point / 240) * 100 + '%',
                  top: 50 - (row.grossBp / spread) * 45 + '%',
                }}
                aria-hidden="true"
                title={describe(row)}
                onClick={() => choose(row.id)}
              />
            ))}
          </div>
          <div className="sample-selection" role="status">
            <strong>{describe(picked)}</strong>
            <div className="sample-yields">
              毛收益 {pct(picked.grossBp)}　扣费后 {pct(picked.netBp)}
            </div>
            <p>{sampleNote(picked)}</p>
          </div>
          <SampleLink key={picked.id} archive={a} picked={picked} />
          <div className="sample-row sample-label" aria-hidden="true">
            <span>编号</span>
            <span>日期</span>
            <span>证券</span>
            <span>毛收益</span>
            <span>扣费后</span>
            <span>当前分类</span>
          </div>
          <div
            className="sample-list"
            role="listbox"
            ref={list}
            tabIndex={0}
            aria-label="留出样本列表"
            aria-activedescendant={'trial-' + active}
            onKeyDown={move}
          >
            {matches.map(row => (
              <div
                className="sample-row"
                role="option"
                id={'trial-' + row.id}
                key={row.id}
                aria-selected={row.id === active}
                onClick={() => {
                  choose(row.id)
                  list.current?.focus({ preventScroll: true })
                }}
              >
                <span>{row.id}</span>
                <span>{row.day}</span>
                <b>{row.name}</b>
                <span>
                  <small>毛 </small>
                  {pct(row.grossBp)}
                </span>
                <span>
                  <small>净 </small>
                  {pct(row.netBp)}
                </span>
                <span>{cohortName[row.cohort]}</span>
              </div>
            ))}
          </div>
        </>
      ) : (
        <div className="sample-empty" role="status">
          没有匹配的样本。
          <button
            className="link"
            onClick={() => {
              find('')
              group('all')
            }}
          >
            清除筛选
          </button>
        </div>
      )}
      <p>
        原始档案 · 看过 31 条　原始记录 · {t.unseen}/{t.required}。复核将 L080、L081
        单独隔离，图表保留原始收益。当前独立次数待核。
      </p>
    </section>
  )
}

export function Trial({ trial: t }: { trial: TrialRecord }) {
  const d = useDesktop()
  const mode = d.view.trialTab ?? 'result'
  const select = (trialTab: Mode) => d.update({ trialTab })
  const [archive, show] = useState<TrialArchive | null>(null)
  const [retry, setRetry] = useState(0)
  const [failed, fail] = useState(false)
  const symbol = d.view.symbol
  const at = d.at
  useEffect(() => {
    let valid = true
    fail(false)
    void window.guanchao
      .trial(symbol, at)
      .then(next => {
        if (!valid) return
        if (
          next.eventId !== t.eventId ||
          next.strategy !== t.strategy ||
          next.samples.length !== t.heldOut ||
          next.curve.length !== 241 ||
          next.sealed > d.snapshot!.date + ' ' + at
        )
          throw new Error('archive changed')
        show(next)
      })
      .catch(() => {
        if (valid) fail(true)
      })
    return () => {
      valid = false
    }
    // Once disclosed this archive is immutable. Playback does not re-fetch on every tick.
  }, [symbol, t.eventId, retry])
  const edge = t.benchmarkBp - t.netBp
  return (
    <section className="trial-report" aria-label="实验报告">
      <div className="trial-top">
        <h1>
          扣费后 {pct(t.netBp)}，落后基准 {pp(edge)} 个百分点
        </h1>
        <div className="trial-meta">
          <b>{t.strategy}</b>
          <span className="down">未过线</span>
          {archive && (
            <span>
              <LockKeyhole size={12} /> {archive.sealed.slice(5, 16)} 封存
            </span>
          )}
          <span className="spacer" />
          <Segmented label="实验视图" value={mode} options={tabs} onChange={select} />
        </div>
      </div>
      {!archive &&
        (failed ? (
          <p role="alert">
            实验明细暂时不可用。
            <button className="link" onClick={() => setRetry(retry + 1)}>
              重新读取
            </button>
          </p>
        ) : (
          <p role="status">读取封存曲线与样本…</p>
        ))}
      <div hidden={mode !== 'result'}>
        <div className="trial-grid">
          <section className="trial-cost" id="experiment-cost" tabIndex={-1} aria-label="实验成本明细">
            <div className="trial-subtitle">
              <h3>成本拆解</h3>
              <button className="link" onClick={() => select('whatif')}>
                试算成本 <ArrowRight size={13} />
              </button>
            </div>
            <Cost trial={t} />
          </section>
          <div className="trial-plot">{archive && <Curve archive={archive} />}</div>
        </div>
        <div className="trial-grid trial-tail">
          <Rules trial={t} />
          <section className="trial-decision">
            <h3>复核时先看什么</h3>
            <p>
              扣费前只领先 {pp(t.grossBp - t.benchmarkBp)} 个百分点，滑点一项就用掉 {pp(t.slippageBp)}{' '}
              个百分点。先核实成交冲击，再看独立样本是否足够。
            </p>
            <button className="link" onClick={() => select('sample')}>
              核对 {t.heldOut} 条留出样本 <ArrowRight size={14} />
            </button>
            <div className="archive-controls">
              {!d.windows && (
                <button
                  className="button"
                  id="review-replay"
                  onClick={() => d.jump('10:33:01', 'B 队复盘')}
                >
                  <History size={14} />
                  回到 10:33:01
                </button>
              )}
              <button className="button" onClick={() => d.navigate('accounts', '实验结果')}>
                查看主模拟账户
              </button>
            </div>
          </section>
        </div>
      </div>
      {archive && (
        <div hidden={mode !== 'sample'}>
          <Samples archive={archive} trial={t} />
        </div>
      )}
      {mode === 'whatif' && <WhatIf trial={t} />}
    </section>
  )
}
