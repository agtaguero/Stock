import { useEffect, useRef, useState } from 'react'
import type { IncomeReview } from '@stock/contracts'
import { ArrowLeftRight, FileUp } from 'lucide-react'
import { useJob } from './useJob'
import {
  compareIncome,
  incomeNumber,
  matchingRows,
  reference,
  units,
  type Filing,
  type MoneyUnit,
} from './incomePair'
import { whole } from './values'
import './income-pair.css'

export async function readIncome(file: File, alive: { current: boolean }) {
  if (file.size === 0 || file.size > 4194304) throw new Error('请选择非空且不超过 4 MiB 的利润表。')
  const data = new Uint8Array(await file.arrayBuffer())
  if (!alive.current) return
  const parsed = await window.guanchao.incomeReview(data)
  if (alive.current) return parsed
}

function Unit({
  side,
  value,
  onChange,
  fixed,
}: {
  side: string
  value: MoneyUnit
  fixed: boolean
  onChange: (value: MoneyUnit) => void
}) {
  return (
    <label>
      {side} 的利润单位
      <select disabled={fixed} value={value} onChange={e => onChange(e.target.value as MoneyUnit)}>
        <option value="">未确认</option>
        {Object.keys(units).map(unit => (
          <option key={unit} value={unit}>
            {unit}
          </option>
        ))}
      </select>
    </label>
  )
}

function Evidence({ side, row, format }: { side: string; row: Filing; format: IncomeReview['format'] }) {
  return (
    <div className="pair-evidence">
      <strong>
        {side}　{reference(row, format)}
      </strong>
      <span>实际公告日　{row.actual ?? '缺失'}</span>
      {format === 'disclosure' ? (
        <span>公告摘录　{[row.profit_unit, row.eps_unit].filter(Boolean).join(' · ')}</span>
      ) : (
        <>
          <span>公告日　{row.announced ?? '缺失'}</span>
          <span>
            公司类型 {row.industry ?? '缺失'}　更新标识 {row.update ?? '缺失'}
          </span>
        </>
      )}
      <span className={row.residual !== null && row.residual !== '0' ? 'warning' : 'muted'}>
        {row.residual === null
          ? '未验合并等式'
          : row.residual === '0'
            ? '三项相符'
            : '原表待核差额 ' + incomeNumber(row.residual) + (row.profit_unit ?? '')}
      </span>
    </div>
  )
}

function Details({
  a,
  b,
  formatA,
  formatB,
}: {
  a: Filing
  b: Filing
  formatA: IncomeReview['format']
  formatB: IncomeReview['format']
}) {
  const [ua, left] = useState<MoneyUnit>(a.profit_unit ?? '')
  const [ub, right] = useState<MoneyUnit>(b.profit_unit ?? '')
  const epsKnown = !!a.eps_unit && !!b.eps_unit
  const [perShare, allow] = useState(epsKnown)
  const [invert, reverse] = useState(false)
  const rows = compareIncome(a, b, ua, ub, perShare, invert)
  const available = rows.filter(r => r.delta !== null)
  const changed = available.filter(r => r.delta !== '0')
  const eps = [a.basic, a.diluted, b.basic, b.diluted].some(n => n !== null)
  const money = [a.parent, a.total, a.minority, b.parent, b.total, b.minority].some(n => n !== null)
  const order = invert ? ['B', 'A'] : ['A', 'B']
  const direction = order[1] + ' − ' + order[0]
  return (
    <>
      <div className="pair-documents">
        <Evidence side="A" row={a} format={formatA} />
        <Evidence side="B" row={b} format={formatB} />
      </div>
      {(!a.industry || !b.industry) && <p className="muted">公司类型不全，请先确认两条记录可比。</p>}
      <div className="pair-units">
        {money && (
          <>
            <Unit side="A" value={ua} fixed={!!a.profit_unit} onChange={left} />
            <Unit side="B" value={ub} fixed={!!b.profit_unit} onChange={right} />
          </>
        )}
        {eps && (
          <label>
            <input
              type="checkbox"
              checked={perShare}
              disabled={epsKnown}
              onChange={e => allow(e.target.checked)}
            />
            两边每股收益均为元/股
          </label>
        )}
      </div>
      <p className="muted">
        文件已标注的单位不可覆盖。其余请按原文确认，未确认时仅列原值。折算为元后仍可能有舍入差异。
      </p>
      <div className="pair-heading">
        <strong role="status">
          可比 {available.length} 项　不同 {changed.length} 项　未算 {rows.length - available.length} 项
        </strong>
        <button type="button" className="link" onClick={() => reverse(!invert)}>
          <ArrowLeftRight size={14} aria-hidden />
          改看 {invert ? 'B − A' : 'A − B'}
        </button>
      </div>
      <div className="pair-grid" role="table" aria-label={'利润表逐项对照，差值为' + direction}>
        <div role="row" className="pair-labels">
          {['科目', ...order, '差值 ' + direction].map(title => (
            <span role="columnheader" key={title}>
              {title}
            </span>
          ))}
        </div>
        {rows.map(r => (
          <div key={r.field} role="row" className="pair-item">
            <div role="rowheader">
              <b>{r.title}</b> <small>{r.unit}</small>
            </div>
            {[r.left, r.right].map((value, i) => (
              <div role="cell" key={order[i]}>
                <span aria-hidden>{order[i]}</span>
                <bdi>{incomeNumber(value)}</bdi>
              </div>
            ))}
            <div
              role="cell"
              className={r.delta === null ? 'muted' : r.delta === '0' ? '' : 'pair-changed'}
            >
              <span aria-hidden>差值 {direction}</span>
              <bdi>
                {r.delta === null
                  ? r.reason
                  : r.delta === '0'
                    ? '0'
                    : (r.delta.startsWith('-') ? '' : '+') + incomeNumber(r.delta)}
              </bdi>
            </div>
          </div>
        ))}
      </div>
      {ua && ub && (
        <details className="pair-original">
          <summary>核对换算前的利润原值</summary>
          {rows
            .filter(r => r.unit === '元')
            .map(({ field, title }) => (
              <p key={field}>
                <b>{title}</b>　A {incomeNumber(a[field])}
                {a[field] === null ? '' : ' ' + ua}　·　B {incomeNumber(b[field])}
                {b[field] === null ? '' : ' ' + ub}
              </p>
            ))}
        </details>
      )}
      <p className="muted">
        A、B 按选择顺序标记。差值只说明两条记录的数值关系，不判定哪条是更正稿，也不代表当时已取得资料。
      </p>
    </>
  )
}

export function IncomeComparison({
  a,
  report,
  before,
}: {
  a: Filing
  report: IncomeReview
  before: string
}) {
  const [other, show] = useState<IncomeReview>()
  const [external, source] = useState(false)
  const [choice, select] = useState('')
  const picker = useRef<HTMLInputElement>(null)
  const alive = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const { busy, run, status } = useJob()
  useEffect(() => {
    alive.current = true
    heading.current?.focus({ preventScroll: true })
    heading.current?.scrollIntoView({ block: 'nearest' })
    return () => {
      alive.current = false
    }
  }, [])
  const file = external ? other : report
  const options = file ? matchingRows(a, file, !external, before) : []
  const selected = options.find(row => String(row.line) === choice)
  function load(file: File) {
    void run('正在本机核对 B 文件', async () => {
      select('')
      show(undefined)
      source(true)
      const result = await readIncome(file, alive)
      if (result && alive.current) show(result)
    })
  }
  return (
    <section className="income-pair" aria-label="对照另一条利润表记录">
      <div className="pair-heading">
        <h4 ref={heading} tabIndex={-1}>
          A　{reference(a, report.format)}　·　{a.symbol}　{a.period}　口径 {a.report}
        </h4>
        <div className="local-actions">
          {external && (
            <button
              className="link"
              type="button"
              disabled={busy}
              onClick={() => {
                select('')
                show(undefined)
                source(false)
              }}
            >
              回到同一文件
            </button>
          )}
          <input
            type="file"
            accept=".csv,.json"
            ref={picker}
            hidden
            aria-label="选择 B 利润表文件"
            disabled={busy}
            onChange={e => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) load(file)
            }}
          />
          <button
            className="button"
            type="button"
            disabled={busy}
            onClick={() => picker.current?.click()}
          >
            <FileUp aria-hidden size={14} />
            {external ? '更换 B 文件' : '另选 B 文件'}
          </button>
        </div>
      </div>
      <p className="muted">
        只列相同证券、报告期、报表口径且公司类型无冲突的记录。
        {before ? '两边实际公告日均须早于 ' + before + '。' : ''}只读核对，不保存，不发送给模型。
      </p>
      {external && status}
      {file && (
        <div className="pair-choice">
          <label>
            B　{external ? '另一文件' : '同一文件'} · 符合条件 {whole(options.length)} 条
            {options.length > 0 ? (
              <select aria-label="选择 B 记录" value={choice} onChange={e => select(e.target.value)}>
                <option value="">选择一条记录</option>
                {options.map(r => (
                  <option key={r.line} value={r.line}>
                    {reference(r, file.format)}　实际公告日 {r.actual ?? '缺失'}　
                    {file.format === 'disclosure'
                      ? (r.profit_unit ?? r.eps_unit)
                      : '更新标识 ' + (r.update ?? '缺失')}
                  </option>
                ))}
              </select>
            ) : null}
          </label>
          {options.length === 0 && (
            <p role="status">没有其他可对照记录。请检查报表口径和日期，或选择另一份利润表。</p>
          )}
        </div>
      )}
      {file && selected && (
        <Details key={selected.line} a={a} b={selected} formatA={report.format} formatB={file.format} />
      )}
    </section>
  )
}
