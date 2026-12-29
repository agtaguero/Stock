import { useEffect, useRef, useState } from 'react'
import { FileUp } from 'lucide-react'
import type { IncomeReview } from '@stock/contracts'
import { useJob } from './useJob'
import { whole } from './values'
import './income.css'

type Row = IncomeReview['entries'][number]
const scopes = [
  '全部报表',
  '合并报表',
  '单季合并',
  '调整单季合并',
  '调整合并',
  '调整前合并',
  '母公司报表',
  '母公司单季',
  '母公司调整单季',
  '母公司调整',
  '母公司调整前',
  '母公司调整前合并',
  '母公司调整前报表',
]
const industries: Record<string, string> = {
  1: '一般工商业',
  2: '银行',
  3: '保险',
  4: '证券',
  7: '多元金融',
}
const pageSize = 10
const group = (row: Row) => [row.symbol, row.period, row.report].join('/')
const difference = (row: Row) => row.residual !== null && row.residual !== '0'

// Never coerce financial values into JS numbers or round per-share figures.
function number(value: string | null) {
  if (value === null) return '缺项'
  const [integer, fraction] = value.split('.')
  return integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (fraction ? '.' + fraction : '')
}

function RecordCard({ row: r, duplicate, json }: { row: Row; duplicate: boolean; json: boolean }) {
  return (
    <li>
      <div className="income-title">
        <b>{r.symbol}</b>
        <span>{r.period}</span>
        <span>
          {scopes[r.report]} · {r.report}
        </span>
        {duplicate && <span className="income-mark">同口径多条</span>}
      </div>
      <p className="muted">
        实际公告日 {r.actual ?? '缺失'}　公告日 {r.announced ?? '缺失'}
      </p>
      <dl className="income-grid">
        {(
          [
            ['归母净利润', r.parent],
            ['净利润', r.total],
            ['少数股东损益', r.minority],
            ['基本每股收益', r.basic],
            ['稀释每股收益', r.diluted],
          ] as const
        ).map(([label, value]) => (
          <div key={label}>
            <dt className="muted">{label}</dt>
            <dd>{number(value)}</dd>
          </div>
        ))}
      </dl>
      <div className="income-foot">
        <strong className={difference(r) ? 'warning' : ''}>
          {r.report > 5
            ? '母公司类 · 不验合并等式'
            : r.residual === null
              ? '三项不全 · 未验算'
              : difference(r)
                ? '待核差额 ' + number(r.residual)
                : '三项相符'}
        </strong>
        <span className="muted">
          {json ? 'JSON 第 ' + r.line + ' 条' : 'CSV 第 ' + r.line + ' 行'}
          {r.industry ? ' · ' + industries[r.industry] : ''}
          {r.update !== null ? ' · 更新标识 ' + r.update : ''}
        </span>
      </div>
    </li>
  )
}

function IncomeRows({ report }: { report: IncomeReview }) {
  const [query, edit] = useState('')
  const [before, cut] = useState('')
  const [scope, select] = useState(0)
  const [issues, only] = useState(false)
  const [page, go] = useState(1)
  const candidates = report.entries.filter(
    r =>
      r.symbol.startsWith(query) &&
      (!scope || r.report === scope) &&
      (!before || (r.actual !== null && r.actual < before)),
  )
  const counts = new Map<string, number>()
  for (const row of candidates) counts.set(group(row), (counts.get(group(row)) ?? 0) + 1)
  const rows = candidates
    .filter(r => !issues || difference(r))
    .sort(
      (a, b) =>
        a.symbol.localeCompare(b.symbol) ||
        b.period.localeCompare(a.period) ||
        a.report - b.report ||
        (b.actual ?? '').localeCompare(a.actual ?? '') ||
        a.line - b.line,
    )
  const size = rows.length
  const pages = Math.ceil(size / pageSize)
  return (
    <section aria-label="利润表核对结果">
      <div className="income-summary">
        <b>有效记录 {whole(report.entries.length)} 条</b>
        <span className="muted">
          相同记录已合并 {whole(report.duplicates)} 条　实际公告日缺失{' '}
          {whole(report.entries.filter(r => !r.actual).length)} 条
        </span>
      </div>
      <div className="income-filters">
        <label>
          证券代码
          <input
            placeholder="代码或前几位"
            value={query}
            maxLength={9}
            autoComplete="off"
            onChange={e => {
              edit(e.target.value.trim().toUpperCase())
              go(1)
            }}
          />
        </label>
        <label>
          报表口径
          <select
            value={scope}
            onChange={e => {
              select(Number(e.target.value))
              go(1)
            }}
          >
            {scopes.map((name, i) => (
              <option key={i} value={i}>
                {i ? i + ' · ' : ''}
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          实际公告日早于
          <input
            type="date"
            value={before}
            onChange={e => {
              cut(e.target.value)
              go(1)
            }}
          />
        </label>
      </div>
      <div className="local-actions income-stats">
        <label>
          <input
            type="checkbox"
            checked={issues}
            onChange={e => {
              only(e.target.checked)
              go(1)
            }}
          />
          只看等式有差额
        </label>
        <button
          type="button"
          className="link"
          disabled={!query && !before && !scope && !issues}
          onClick={() => {
            edit('')
            select(0)
            cut('')
            only(false)
            go(1)
          }}
        >
          重置筛选
        </button>
      </div>
      {before && (
        <p className="muted">不包含 {before} 当天及实际公告日缺失的记录。筛选不代表当时已取得或可用。</p>
      )}
      <p role="status">
        当前 {whole(size)} 条　相符 {whole(rows.filter(r => r.residual === '0').length)} 条　有差额{' '}
        {whole(rows.filter(difference).length)} 条　未验算{' '}
        {whole(rows.filter(r => r.residual === null).length)} 条
      </p>
      <p className="muted">
        原始单位，未换算。差额 ＝ 净利润 − 归母净利润 − 少数股东损益。差额可能来自舍入，请复核原文。
      </p>
      {pages > 1 && (
        <nav className="income-pager" aria-label="利润表翻页">
          <button type="button" className="button" disabled={page === 1} onClick={() => go(page - 1)}>
            上一页
          </button>
          <span role="status">
            第 {page} / {pages} 页
          </span>
          <button
            type="button"
            className="button"
            disabled={page === pages}
            onClick={() => go(page + 1)}
          >
            下一页
          </button>
        </nav>
      )}
      <ol className="income-rows" aria-label="逐条利润表">
        {rows.slice((page - 1) * pageSize, page * pageSize).map(r => (
          <RecordCard
            key={r.line}
            row={r}
            json={report.format === 'json'}
            duplicate={counts.get(group(r))! > 1}
          />
        ))}
      </ol>
    </section>
  )
}

export function IncomeCheck() {
  const [report, show] = useState<IncomeReview>()
  const ref = useRef<HTMLInputElement>(null)
  const alive = useRef(false)
  const { busy, run, status } = useJob()
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  function load(file: File) {
    void run('正在本机核对利润表', async () => {
      show(undefined)
      if (file.size === 0 || file.size > 4194304) throw new Error('请选择非空且不超过 4 MiB 的利润表。')
      const data = new Uint8Array(await file.arrayBuffer())
      if (!alive.current) return
      const parsed = await window.guanchao.incomeReview(data)
      if (alive.current) show(parsed)
    })
  }
  return (
    <section className="income-check" aria-label="本机利润表">
      <div className="local-banner">
        <div>
          <strong>查看利润表</strong>
          <p className="muted">
            Tushare 利润表 CSV 或响应 JSON，最多 2,000 条、4 MiB。只在本机核对，不保存，不发送给模型。
          </p>
        </div>
        <div className="local-actions">
          <input
            type="file"
            accept=".csv,.json"
            aria-label="选择利润表文件"
            ref={ref}
            hidden
            disabled={busy}
            onChange={e => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) load(file)
            }}
          />
          {report && (
            <button type="button" className="link" onClick={() => show(undefined)}>
              清空结果
            </button>
          )}
          <button
            type="button"
            className="button primary"
            disabled={busy}
            onClick={() => ref.current?.click()}
          >
            <FileUp size={15} />
            {report ? '更换文件' : '选择利润表'}
          </button>
        </div>
      </div>
      <details className="local-guide">
        <summary>文件字段与核对范围</summary>
        <p>
          必需列为
          ts_code、ann_date、f_ann_date、end_date、report_type。以下五项至少保留一项，其余留空表示缺项。
        </p>
        <p>
          归母净利润 n_income_attr_p、净利润 n_income、少数股东损益 minority_gain、基本每股收益
          basic_eps、稀释每股收益 diluted_eps。可附 comp_type 和 update_flag。
        </p>
        <p>
          只对类型 1 至 5
          且利润三项齐全的记录验算。金额未标明单位，请查原文件。日期不代表取得或可用时刻。相同证券、报告期与报表类型下的不同记录分别保留，不根据更新标识推断更正顺序。
        </p>
      </details>
      {status}
      {report && <IncomeRows report={report} />}
    </section>
  )
}
