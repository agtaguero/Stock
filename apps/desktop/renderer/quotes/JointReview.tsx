import { useLayoutEffect, useRef, useState } from 'react'
import { FileUp } from 'lucide-react'
import type { JointClocks, QuoteFreshness } from '@stock/contracts'
import { Segmented } from '@stock/ui'
import { problem } from '../local/values'
import { Breakdown, Distribution, modes, SpanPicker, type Mode } from './ClockParts'
import { count } from './DayChart'
import { checkQuoteFile } from './fileReport'
import { percent, spanLabel } from './freshness'
import { inspectJoint, jointCounts, type Joint } from './jointClocks'

const metrics = [
  ['neither', '均未满足'],
  ['price_difference', '同刻价差'],
  ['different_reference', '昨收不同'],
] as const
type Metric = (typeof metrics)[number][0]
const captions = {
  neither: '两路都未满足',
  price_difference: '同刻价格不同',
  different_reference: '两路昨收不同',
}

function Classes({ row }: { row: Joint }) {
  const { aligned } = jointCounts(row)
  return (
    <div className="joint-rows">
      <div className="fresh-break">
        <span>
          仅甲符合 <b>{count(row.left_only)}</b>
        </span>
        <span>
          仅乙符合 <b>{count(row.right_only)}</b>
        </span>
        <span>
          都未满足 <b>{count(row.neither)}</b>
        </span>
        <span>
          最长连续缺口 <b>{count(row.longest)} 次</b>
        </span>
      </div>
      <div className="fresh-break">
        <span>
          昨收不同 <b>{count(row.different_reference)}</b>
        </span>
        <span>
          甲成交较新 <b>{count(row.left_newer)}</b>
        </span>
        <span>
          乙成交较新 <b>{count(row.right_newer)}</b>
        </span>
        <span>
          同刻同价 <b>{aligned ? count(row.equal) : '—'}</b>
        </span>
        <span>
          同刻异价 <b>{aligned ? count(row.price_difference) : '—'}</b>
        </span>
      </div>
    </div>
  )
}

function Side({ side, report, k, i }: { side: string; report: QuoteFreshness; k: number; i: number }) {
  const { total, spans } = report.profiles[k]
  return (
    <details className="fresh-more">
      <summary>
        {side} · 符合 {count(total.fresh)} / {count(total.due)} 次（{percent(total)}）
      </summary>
      {report.reference_conflict && (
        <p className="fresh-warning">此表出现多种昨收，从发现冲突起不再核价。</p>
      )}
      <p>
        {count(report.rows)} 行，进入时段 {count(report.placed)} 行，窗外或跨段 {count(report.outside)}{' '}
        行，缺可用时刻 {count(report.undated)} 行。旧成交迟到 {count(report.late)} 行，同一可用时刻{' '}
        {count(report.tied)} 行。
      </p>
      <strong>全天</strong>
      <Breakdown slice={total} />
      <strong>
        {spanLabel(i)} · 符合 {count(spans[i].fresh)} / {count(spans[i].due)} 次
      </strong>
      <Breakdown slice={spans[i]} />
      <Distribution label="采集端接收时" data={report.receipt_us} />
      <Distribution label="本档检查时" data={total.age_us} />
      <p>接收年龄按记录算。检查年龄按可计时的检查点算，含过期价格。两者都以成交时刻为起点。</p>
    </details>
  )
}

function Session({ report }: { report: JointClocks }) {
  const [mode, select] = useState<Mode>('0')
  const [selected, mark] = useState<Metric>('neither')
  const [i, choose] = useState(0)
  const k = Number(mode)
  const { total, spans } = report.profiles[k]
  const {
    limit,
    total: { due },
  } = report.left.profiles[k]
  const { both, aligned } = jointCounts(total)
  const metric = !aligned && selected === 'price_difference' ? 'neither' : selected
  const part = jointCounts(spans[i])
  const missingBasis = report.left.reference_conflict || report.right.reference_conflict
  return (
    <section className="fresh-result joint-result" aria-label="两路时效结果">
      <div className="fresh-row">
        <strong>
          {report.left.mode === 'local' ? '本机两表' : '虚构两路样例'} · 甲 {count(report.left.rows)}{' '}
          行，乙 {count(report.right.rows)} 行
        </strong>
        <Segmented label="检查频率" value={mode} options={modes} onChange={select} />
      </div>
      <div aria-live="polite" aria-atomic>
        <div className="fresh-summary">
          <div>
            <span>应查次数</span>
            <strong>{count(due)}</strong>
          </div>
          <div>
            <span>两路都符合</span>
            <strong>{count(both)}</strong>
          </div>
          <div>
            <span>同刻同昨收</span>
            <strong>{count(aligned)}</strong>
          </div>
          <div>
            <span>其中价格不同</span>
            <strong>{aligned ? count(total.price_difference) : '—'}</strong>
          </div>
        </div>
        <p>
          报价年龄最多 {limit} 秒。
          {aligned
            ? '同刻同昨收才核对原价，仍不能判断是不是同一笔成交。'
            : '没有同刻同昨收的检查点，价格无法核对。'}
        </p>
        {missingBasis && <p className="fresh-warning">有来源的昨收发生冲突，请展开分路结果。</p>}
        <Classes row={total} />
      </div>
      <div className="fresh-row">
        <strong>各时段次数</strong>
        <Segmented
          label="时段统计项"
          value={metric}
          options={aligned ? metrics : metrics.filter(item => item[0] !== 'price_difference')}
          onChange={x => {
            mark(x)
            const first = spans.findIndex(s => s[x] > 0)
            if (first >= 0) choose(first)
          }}
        />
      </div>
      <SpanPicker numbers={spans.map(s => s[metric])} label={captions[metric]} i={i} choose={choose} />
      <div className="fresh-selected" role="status" aria-atomic>
        <div className="fresh-row">
          <strong>
            {spanLabel(i)} · {captions[metric]} {count(spans[i][metric])} 次
          </strong>
          <span>
            两路都符合 {count(part.both)} 次 · 可比 {count(part.aligned)} 次
          </span>
        </div>
        <Classes row={spans[i]} />
      </div>
      <Side side="甲" report={report.left} k={k} i={i} />
      <Side side="乙" report={report.right} k={k} i={i} />
      <p className="online-note">
        北京时间，每格 15 分钟，末格 12
        分钟。两路都符合时先查昨收，再看成交时刻。单路符合不会补作另一路的报价。午休前后分开计连续缺口，停牌仍计入应查次数。
      </p>
    </section>
  )
}

export default function JointReview() {
  const left = useRef<HTMLInputElement>(null)
  const right = useRef<HTMLInputElement>(null)
  const first = useRef<HTMLButtonElement>(null)
  const [a, setA] = useState<File | null>(null)
  const [b, setB] = useState<File | null>(null)
  const [report, show] = useState<JointClocks | null>(null)
  const [error, fail] = useState('')
  const [busy, waiting] = useState(false)
  const pending = useRef<{ current: boolean } | null>(null)
  function cancel() {
    if (pending.current) pending.current.current = false
    pending.current = null
  }
  useLayoutEffect(() => cancel, [])
  function reset() {
    cancel()
    show(null)
    fail('')
    waiting(false)
  }
  function attach(file: File, side: 0 | 1) {
    reset()
    const set = side === 0 ? setA : setB
    set(null)
    try {
      checkQuoteFile(file)
      set(file)
    } catch (error) {
      fail(problem(error))
    }
  }
  async function run(files: readonly [File, File] | null) {
    if (pending.current) return
    if (!files) {
      setA(null)
      setB(null)
    }
    const active = { current: true }
    pending.current = active
    show(null)
    fail('')
    waiting(true)
    try {
      const result = await inspectJoint(files, active)
      if (active.current && result) show(result)
    } catch (error) {
      if (active.current) fail(problem(error))
    } finally {
      if (active.current) {
        pending.current = null
        waiting(false)
      }
    }
  }
  return (
    <div className="joint-review">
      <p>
        同一只沪深股票、同一已结束的交易日，分别选两份 11 列时效 CSV。每份至多 4 MiB、20,000
        行。不同来源编号不能证明上游独立。
      </p>
      <div className="quote-file-actions">
        {(
          [
            ['甲', left, a],
            ['乙', right, b],
          ] as const
        ).map(([side, ref, item], index) => (
          <span key={side}>
            <input
              hidden
              type="file"
              accept=".csv"
              aria-label={side + '路时效 CSV'}
              ref={ref}
              onChange={e => {
                const file = e.currentTarget.files?.[0]
                e.currentTarget.value = ''
                if (file) attach(file, index === 0 ? 0 : 1)
              }}
            />
            <button
              type="button"
              className="button"
              ref={index === 0 ? first : null}
              onClick={() => ref.current?.click()}
            >
              <FileUp size={15} />
              {item ? '更换' : '选择'}
              {side}表
            </button>
          </span>
        ))}
        <button
          type="button"
          className="button"
          disabled={!a || !b || busy}
          onClick={() => {
            if (a && b) void run([a, b])
          }}
        >
          核对两路
        </button>
        <button type="button" className="button" disabled={busy} onClick={() => void run(null)}>
          试用两路样例
        </button>
        {(a || b || report || error || busy) && (
          <button
            className="link"
            type="button"
            onClick={() => {
              reset()
              setA(null)
              setB(null)
              first.current?.focus()
            }}
          >
            清除两表
          </button>
        )}
      </div>
      <p className="online-note">
        只在本机核对。切换方式或试用样例会取消文件选择，不改原件。合成结果不计入实测。
      </p>
      {busy && <p role="status">正在逐点对照两路…</p>}
      {error && (
        <p role="alert" className="warning local-info">
          {error}
        </p>
      )}
      {report && <Session report={report} />}
    </div>
  )
}
