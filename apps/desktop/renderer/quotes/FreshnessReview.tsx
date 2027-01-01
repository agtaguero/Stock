import { useLayoutEffect, useRef, useState } from 'react'
import { FileUp } from 'lucide-react'
import { Segmented } from '@stock/ui'
import type { QuoteFreshness } from '@stock/contracts'
import { count } from './DayChart'
import { problem } from '../local/values'
import { inspectFreshness, percent, seconds, spanLabel } from './freshness'
import { Breakdown, Distribution, descriptions, modes, SpanPicker, type Mode } from './ClockParts'
import JointReview from './JointReview'
import template from './freshness-template.csv?raw'
import './freshness.css'

function Session({ report, clear }: { report: QuoteFreshness; clear: () => void }) {
  const [mode, select] = useState<Mode>('0')
  const [i, choose] = useState(0)
  const profile = report.profiles[Number(mode)]
  const { total, spans, limit } = profile
  const active = spans[i]
  const missing = total.due - total.fresh
  return (
    <section className="fresh-result" aria-label="盘中时效结果">
      <div className="fresh-row">
        <strong>
          {report.mode === 'local' ? '本机文件' : '虚构断流样例'} · {count(report.rows)} 行
        </strong>
        <button type="button" className="link" onClick={clear}>
          清除时效结果
        </button>
      </div>
      <div className="fresh-row">
        <Segmented label="检查频率" value={mode} options={modes} onChange={select} />
        <span>{descriptions[Number(mode)]}</span>
      </div>
      <div className="fresh-summary" aria-live="polite" aria-atomic>
        <div>
          <span>价格在 {limit} 秒内</span>
          <strong>{percent(total)}</strong>
        </div>
        <div>
          <span>符合 / 应查</span>
          <strong>
            {count(total.fresh)} / {count(total.due)}
          </strong>
        </div>
        <div>
          <span>未满足</span>
          <strong>{count(missing)} 次</strong>
        </div>
        <div>
          <span>最长连续未满足</span>
          <strong>{count(total.longest)} 次</strong>
        </div>
      </div>
      <Breakdown slice={total} />
      <div className="fresh-row">
        <b>分时段看未满足次数</b>
        <span>上海时间 · 每格 15 分钟，末格 12 分钟</span>
      </div>
      <SpanPicker numbers={spans.map(s => s.due - s.fresh)} label="未满足" i={i} choose={choose} />
      <div className="fresh-selected" role="status" aria-atomic>
        <div className="fresh-row">
          <strong>{spanLabel(i)}</strong>
          <span>
            {percent(active)} 符合 · {count(active.fresh)} / {count(active.due)} 次
          </span>
          <span>年龄 P95 {seconds(active.age_us?.p95)}</span>
        </div>
        <Breakdown slice={active} />
      </div>
      <p className="online-note">
        只看采集端声明的成交与可用时刻。午休清空上一段价格。没有独立停牌证明，标记停牌仍计入应查次数。
      </p>
      <details className="fresh-more">
        <summary>核对接收和检查时的年龄、缺项与迟到记录</summary>
        <Distribution label="采集端接收时" data={report.receipt_us} />
        <Distribution label="本档检查时" data={total.age_us} />
        <p>
          接收年龄按记录计算。检查年龄按每个检查点与当时可见的成交时刻之差计算，包含过期价，沿用旧值会逐渐变老。两行分母不同，都不能当作网络耗时。
        </p>
        <p>
          进入时段 {count(report.placed)} 行　窗外或跨段 {count(report.outside)} 行　缺可用时刻{' '}
          {count(report.undated)} 行
        </p>
        <p>
          其中旧成交迟到 {count(report.late)} 行，相同可用时刻 {count(report.tied)} 行。分布用最近秩，P95
          指至少 95% 的可计时样本不超过该年龄。
        </p>
      </details>
      {(report.undated > 0 || report.reference_conflict) && (
        <p className="fresh-warning">
          {report.undated > 0 ? '有记录缺可用时刻，无法放入时间轴。' : ''}
          {report.reference_conflict ? '同一日的昨收不一致，自冲突出现起暂停采用。' : ''}
        </p>
      )}
      <p>仅作历史核查。未验证来源权限、授时或连续采集，不增加盘中比测天数。</p>
    </section>
  )
}

function SingleReview() {
  const file = useRef<HTMLInputElement>(null)
  const pick = useRef<HTMLButtonElement>(null)
  const running = useRef<{ current: boolean } | null>(null)
  const [busy, waiting] = useState(false)
  const [error, fail] = useState('')
  const [report, show] = useState<QuoteFreshness | null>(null)
  useLayoutEffect(
    () => () => {
      if (running.current) running.current.current = false
    },
    [],
  )
  async function review(input: File | null) {
    if (running.current) return
    const active = { current: true }
    running.current = active
    show(null)
    fail('')
    waiting(true)
    try {
      const result = await inspectFreshness(input, active)
      if (active.current && result) show(result)
    } catch (error) {
      if (active.current) fail(problem(error))
    } finally {
      if (active.current) {
        running.current = null
        waiting(false)
      }
    }
  }
  return (
    <>
      <p>
        选一只沪深股票、一个来源、一个已结束的交易日。按固定时刻复查，当时能否看到足够新的成交价。仅限早于今天的文件，最多
        4 MiB、20,000 行。
      </p>
      <div className="quote-file-actions">
        <input
          hidden
          type="file"
          accept=".csv"
          aria-label="时效检查 CSV"
          ref={file}
          disabled={busy}
          onChange={e => {
            const item = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            if (item) void review(item)
          }}
        />
        <button
          className="button"
          ref={pick}
          type="button"
          disabled={busy}
          onClick={() => file.current?.click()}
        >
          <FileUp size={15} />
          选择时效文件
        </button>
        <button className="button" type="button" disabled={busy} onClick={() => void review(null)}>
          试用断流样例
        </button>
      </div>
      {busy && <p role="status">正在按三个频率复查…</p>}
      {error && (
        <p role="alert" className="warning local-info">
          {error}
        </p>
      )}
      {report && (
        <Session
          report={report}
          clear={() => {
            show(null)
            pick.current?.focus()
          }}
        />
      )}
    </>
  )
}

export default function FreshnessReview() {
  const [kind, setKind] = useState<'single' | 'joint'>('single')
  return (
    <div className="quote-fresh">
      <div className="fresh-row">
        <Segmented
          label="时效核对方式"
          value={kind}
          options={[
            ['single', '单路时效'],
            ['joint', '两路同查'],
          ]}
          onChange={setKind}
        />
      </div>
      {kind === 'single' ? <SingleReview /> : <JointReview />}
      <details className="quote-file-guide">
        <summary>时效 CSV 模板与口径</summary>
        <p>
          沿用单份核对的 11 列，UTF-8
          编码。下方为虚构短样例，故意留出大段空白。成交、发布、接收和可用时刻用带时区的日期时间。价格、昨收均为整数分，原价填
          raw，交易状态填 trading、halted 或 unknown。
        </p>
        <textarea readOnly aria-label="虚构时效模板" rows={5} spellCheck={false} value={template} />
        <p>
          连续竞价按 09:30 至 11:30、13:00 至 14:57
          的左闭右开区间检查。可用时刻不晚于检查点才纳入。流入旧事件不回写历史，同刻多条暂不采用。分钟线和只有日期的延迟报价不能补作这些记录。
        </p>
      </details>
    </div>
  )
}
