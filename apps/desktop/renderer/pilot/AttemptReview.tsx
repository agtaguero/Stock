import { useEffect, useRef, useState } from 'react'
import { Row, Segmented } from '@stock/ui'
import pending from '../../../../docs/evidence/p2/attempts-before.csv?raw'
import confirmed from '../../../../docs/evidence/p2/attempts-after.csv?raw'
import { routes, wholeYuan, type Statement } from '../research/attempts'
import { header, InputIssue, parseAttempts, readAttempts } from './attemptInput'

const examples = {
  before: parseAttempts(new TextEncoder().encode(pending)),
  after: parseAttempts(new TextEncoder().encode(confirmed)),
}
const titles = {
  done: '完成',
  rejected: '失败',
  cancelled: '已取消',
  waiting: '等待',
} as const
type Mode = 'before' | 'after' | 'own'

function Totals({ data: r, own }: { data: Statement; own: boolean }) {
  return (
    <div className="cloud-recap" aria-live="polite" aria-atomic>
      <span>{own ? '本人去标识表 · 申报金额' : '合成样例 · 模拟金额'} · 人民币</span>
      <strong>{r.finalFen === null ? r.pending + ' 笔未决' : wholeYuan(r.finalFen) + ' 已核清'}</strong>
      <Row name="已结算">{wholeYuan(r.settledFen)}</Row>
      <Row name="仍占用">{wholeYuan(r.heldFen)}</Row>
      <Row name="已释放的预留">{wholeYuan(r.releasedFen)}</Row>
      {r.excessFen > 0 && (
        <p role="alert">有尝试超过预留，累计多出 {wholeYuan(r.excessFen)}。请先核对原账单。</p>
      )}
      {r.months.map(m => (
        <Row key={m.month} name={m.month}>
          {wholeYuan(m.settledFen)} 已结 · {m.pending} 笔未决
        </Row>
      ))}
      <p>未决包括在途、预留与待核。按各笔原账期归类，已释放的预留不算支出。</p>
    </div>
  )
}

function Breakdown({ data: r }: { data: Statement }) {
  const grouped = [
    ['套餐完成', r.jobs.filter(j => j.stage === 'done' && j.route === 'openai-subscription')],
    ['按量完成', r.jobs.filter(j => j.stage === 'done' && j.route !== 'openai-subscription')],
    ['失败', r.jobs.filter(j => j.stage === 'rejected')],
    ['取消', r.jobs.filter(j => j.stage === 'cancelled')],
    ['等待', r.jobs.filter(j => j.stage === 'waiting')],
  ] as const
  return (
    <>
      <dl className="cloud-categories" aria-label="按任务结果分别列出已结费用">
        {grouped.map(([label, rows]) => (
          <div key={label}>
            <dt>
              {label} · {rows.length} 项
            </dt>
            <dd>{wholeYuan(rows.reduce((sum, j) => sum + j.settledFen, 0))}</dd>
          </div>
        ))}
      </dl>
      <details className="cloud-detail">
        <summary>按任务查看尝试、发出和费用</summary>
        <ul>
          {r.jobs.map(j => (
            <li key={j.job}>
              <b>
                {j.job} · {titles[j.stage as keyof typeof titles]}
              </b>
              <span>{j.route !== 'fixture' && routes[j.route]}</span>
              <span>
                尝试 {j.attempts} · 发出 {j.dispatched} · 释放 {j.released}
              </span>
              <span>
                {wholeYuan(j.settledFen)} 已结
                {j.pending ? ' · ' + j.pending + ' 笔未决，占用 ' + wholeYuan(j.heldFen) : ''}
              </span>
            </li>
          ))}
        </ul>
      </details>
    </>
  )
}

export default function AttemptReview() {
  const [mode, change] = useState<Mode>('before')
  const [own, setOwn] = useState<ReturnType<typeof parseAttempts> | null>(null)
  const [notice, tell] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const sequence = useRef(0)
  useEffect(
    () => () => {
      sequence.current++
    },
    [],
  )
  function reset(choice: Mode) {
    sequence.current++
    change(choice)
    setOwn(null)
    tell('')
    if (input.current) input.current.value = ''
  }
  async function read(file: File) {
    reset('own')
    const seq = sequence.current
    tell('正在本机复核…')
    try {
      const next = await readAttempts(file)
      if (seq !== sequence.current) return
      setOwn(next)
      tell('已在本机读取。未核实来源、费率和实际扣款。')
    } catch (error) {
      if (seq === sequence.current)
        tell(error instanceof InputIssue ? error.message : '无法读取，请检查文件并重试。')
    }
  }
  const result = mode === 'own' ? own : examples[mode]
  const r = result?.report
  return (
    <section className="cloud-attempt" aria-label="多次尝试核账">
      <div className="cloud-study">
        <div>
          <h4>一个任务发出了几次？</h4>
          <Segmented
            label="多次尝试来源"
            value={mode}
            onChange={v => v !== mode && reset(v)}
            options={
              [
                ['before', '回执未齐'],
                ['after', '补齐回执'],
                ['own', '本人表格'],
              ] as const
            }
          />
          {mode === 'own' && (
            <>
              <p>只选去标识的 CSV。请勿放入账号、原始请求号、密钥或对话。切换来源或退出即清除。</p>
              <div className="cloud-attempt-pick">
                <input
                  ref={input}
                  hidden
                  type="file"
                  aria-label="去标识费用 CSV"
                  accept=".csv"
                  onChange={event => {
                    const f = event.currentTarget.files?.[0]
                    event.currentTarget.value = ''
                    if (f) void read(f)
                  }}
                />
                <button type="button" className="button primary" onClick={() => input.current?.click()}>
                  选择费用表
                </button>
                <button type="button" className="link" onClick={() => reset('own')}>
                  清除费用表
                </button>
              </div>
              <p role="status">{notice}</p>
            </>
          )}
          {r && (
            <div className="cloud-attempt-count">
              <strong>
                {r.jobs.length} 项任务 · {r.attempts} 次尝试
              </strong>
              <span>
                发出 {r.dispatched} 次 · 发出前释放 {r.released} 次
              </span>
              <p>忽略 {result?.repeated} 条重复行。每个任务只计一种结果，结算后仍可能失败或取消。</p>
            </div>
          )}
          {mode !== 'own' && (
            <p>
              查看两笔跨月回执。失败任务补记 0.75 元，另有一次套餐尝试没有另计金额，两项结果保持原样。
            </p>
          )}
        </div>
        {r ? (
          <Totals data={r} own={mode === 'own'} />
        ) : (
          <div className="cloud-recap">
            <span>本人表格 · 一份计划一张表</span>
            <strong>等待选择文件</strong>
            <p>UTF-8，最多 512 行、128 KiB。按人民币整数分填写。这里只复核你填写的记录。</p>
          </div>
        )}
      </div>
      {r && <Breakdown key={mode} data={r} />}
      {mode === 'own' && (
        <details className="cloud-detail">
          <summary>查看十列表头与填写示例</summary>
          <p>
            任务号 T 和三位数字，尝试号 R 和三位数字。先写本任务总尝试数，再写从 1
            开始的序号。零次尝试的两项都写 0，末五列留空。
          </p>
          <code>{header}</code>
          <code>T001,qwen-metered,done,2,1,R001,2026-12,released,120,</code>
          <code>T001,qwen-metered,done,2,2,R002,2027-01,settled,120,85</code>
          <p>
            可填 openai-subscription、deepseek-metered 或 qwen-metered。套餐预留为 0，按量预留须大于
            0。结果选 done、rejected、cancelled 或 waiting。账务状态选 reserved、released、sent、unknown
            或 settled，只有 settled 填最后一列。
          </p>
        </details>
      )}
      <p>模型费用与模拟账户分开。此表不参与预算、调用或团队配置，也不估算个人套餐余额。</p>
    </section>
  )
}
