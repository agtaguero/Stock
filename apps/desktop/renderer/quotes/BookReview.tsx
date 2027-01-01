import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { FileUp } from 'lucide-react'
import { Segmented } from '@stock/ui'
import { count, money } from './DayChart'
import { BookError, parseBook, readBook, type BookDay } from './bookInput'
import {
  clockLabel,
  clockBreakdown,
  clockRange,
  receiptClocks,
  lateProof,
  proofLabel,
  reasons,
  replayBook,
  samplePlan,
  type Exclusion,
  type Finding,
  type PlanText,
  type ReceiptChoice,
} from './bookDelay'
import template from './book-template.csv?raw'
import './book.css'

const blank: PlanText = { side: 'buy', start: '', stop: '', limit: '', phone: '', email: '', seen: '' }

function Guide() {
  const target = useRef<HTMLTextAreaElement>(null)
  return (
    <details className="quote-file-guide">
      <summary>盘口 CSV 模板与时间规则</summary>
      <p>这是虚构的 TEST19 买入样例。与成交明细、日线和最新价模板不同。不要带入个人身份或账户资料。</p>
      <textarea
        readOnly
        ref={target}
        spellCheck={false}
        aria-label="虚构盘口 CSV 模板"
        rows={5}
        value={template}
      />
      <div className="quote-file-actions">
        <button
          className="button"
          type="button"
          onClick={() => {
            target.current?.focus()
            target.current?.select()
          }}
        >
          全选盘口模板
        </button>
        <span>按 Ctrl + C 复制，另存为 UTF-8 CSV。</span>
      </div>
      <ul>
        <li>
          每份限同一来源代号、带市场后缀的沪深代码、已过的一个开市日。交易日填 YYYY-MM-DD，原价填
          raw。TEST19 仅作虚构标记。
        </li>
        <li>
          盘口发生、发布、接收、可用四个时刻均为当日北京时间，依次不早于前一项。统一填 HH:MM:SS，或全部附
          3 或 6 位小数。
        </li>
        <li>
          买一和卖一以整数分填写，缺失留空。仅 trading 参与，halted 和 unknown
          保留但跳过。交叉或单边盘口不使用。
        </li>
        <li>
          按可用先后找第一条，发生时刻必须晚于起算秒，可用时刻须早于失效。只看同一连续竞价时段内的盘口。发生至可用的时差计入精度上界后不得超过
          3 秒。
        </li>
        <li>
          重报或旧记录不替换新盘口，同时可用且顺序未明的多条新记录一起跳过。仅比较报价，不推断成交、排队或收益。
        </li>
      </ul>
    </details>
  )
}

function FindingRow({
  row,
  baseline,
  precision,
}: {
  row: Finding
  baseline: number | null
  precision: BookDay['precision']
}) {
  const price = row.price
  const change = price !== null && baseline !== null ? price - baseline : null
  const entries = Object.keys(row.excluded) as Exclusion[]
  const content = (
    <>
      <strong>{row.label}</strong>
      <span>
        {clockLabel(row.from)}
        {row.via && <span className="book-via">{row.via}</span>}
      </span>
      {row.item && price !== null ? (
        <>
          <span className="book-visible">
            <small>可用 </small>
            {clockLabel(row.item.visible, precision)}
          </span>
          <b>{money(price / 100)}</b>
          <span className="book-change">
            <small>差额 </small>
            {change === null ? '—' : (change > 0 ? '+' : '') + money(change / 100)}
          </span>
        </>
      ) : (
        <span className="book-missed">{row.state}</span>
      )}
    </>
  )
  if (!entries.length && !row.item) return <div className="book-static book-grid">{content}</div>
  return (
    <details>
      <summary>
        <span className="book-grid">{content}</span>
      </summary>
      <div className="book-detail">
        {row.item && (
          <>
            <b>文件第 {row.item.line} 行</b>
            <dl>
              {(
                [
                  ['盘口', row.item.event],
                  ['发布', row.item.published],
                  ['接收', row.item.received],
                  ['可用', row.item.visible],
                ] as const
              ).map(([label, us]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{clockLabel(us, precision)}</dd>
                </div>
              ))}
            </dl>
          </>
        )}
        {entries.length ? (
          <>
            <p>{row.item ? '选中前跳过的记录' : '观察范围内未采用的记录'}，每行只列首个原因。</p>
            <ul>
              {entries.map(key => {
                const value = row.excluded[key]!
                return (
                  <li key={key}>
                    {reasons[key]} · {count(value.count)} 条，例见第 {value.line} 行
                  </li>
                )
              })}
            </ul>
          </>
        ) : (
          <p>首条记录已符合本次条件。</p>
        )}
      </div>
    </details>
  )
}

function ClockCheck({ book, input, choice }: { book: BookDay; input: PlanText; choice: ReceiptChoice }) {
  const [opened, setOpen] = useState(false)
  const [limits, setLimits] = useState({ phone: 1, email: 1 })
  const [wait, setWait] = useState('5')
  const result = useMemo(
    () => (opened ? receiptClocks(book, input, choice, limits) : null),
    [book, choice, input, limits, opened],
  )
  const row = result?.rows.find(r => String(r.minutes) === wait)
  const view = row && clockBreakdown(row, book.precision)
  return (
    <details className="book-offset" onToggle={e => setOpen(e.currentTarget.open)}>
      <summary>送达时间有偏差，结果会变吗？</summary>
      <p>假设仅送达记录有误差，最早不早于生效，最晚不晚于获证。其他时钟和原表不变。</p>
      <div className="book-bounds">
        {(
          [
            ['phone', '手机'],
            ['email', '邮件'],
          ] as const
        ).map(([k, title]) => (
          <label key={k}>
            {title}最大偏差
            <select
              value={limits[k]}
              aria-label={title + '最大偏差'}
              onChange={e => setLimits({ ...limits, [k]: Number(e.target.value) })}
            >
              {Array.from({ length: 61 }, (_, s) => (
                <option key={s} value={s}>
                  {s === 0 ? '不偏移' : '±' + s + ' 秒'}
                </option>
              ))}
            </select>
            <small>{clockRange(result?.[k] ?? null)}</small>
          </label>
        ))}
      </div>
      <div className="book-head">
        <Segmented
          label="偏差检查等待时间"
          value={wait}
          onChange={setWait}
          options={[
            ['1', '1 分钟'],
            ['5', '5 分钟'],
            ['15', '15 分钟'],
            ['30', '30 分钟'],
          ]}
        />
      </div>
      {view && (
        <>
          <p className="book-verdict" role="status">
            <strong>{view.verdict}</strong>
            <span>{view.lead}</span>
          </p>
          {view.lines.map(({ from, quote, which }) => (
            <div className="book-band" key={from}>
              <span>起算 {from}</span>
              <strong>{quote}</strong>
              {which && <small>{which}</small>}
            </div>
          ))}
          <p>只按整秒比较候选报价。分段数量不代表出现概率。</p>
        </>
      )}
    </details>
  )
}

function Results({
  book,
  input,
  initial,
}: {
  book: BookDay
  input: PlanText
  initial: ReturnType<typeof replayBook>
}) {
  const [choice, setChoice] = useState<ReceiptChoice>('first')
  const [result, setResult] = useState(initial)
  const { rows, receipt, plan } = result
  const field = plan.side === 'buy' ? '卖一' : '买一'
  return (
    <section className="book-results" aria-label="盘口延迟核对结果">
      <div className="book-head">
        <strong>等待后能看到的首条{field}报价</strong>
        <Segmented
          label="送达对照"
          value={choice}
          onChange={next => {
            setResult(replayBook(book, input, next))
            setChoice(next)
          }}
          options={[
            ['first', plan.proof ? '两路合看' : '最先送达'],
            ['phone', '仅手机'],
            ['email', '仅邮件'],
            ['none', '无回执'],
          ]}
        />
      </div>
      <p role="status">
        {plan.proof ? (
          <>
            <span className="book-receipts">
              <strong>
                {plan.proof.cut === null ? '全日复查' : '截至 ' + clockLabel(plan.proof.cut)}
              </strong>
              <span>手机 · {proofLabel(plan.proof.phone)}</span>
              <span>邮件 · {proofLabel(plan.proof.email)}</span>
            </span>
            {receipt.at === null ? '所选范围无有效回执，四档不起算。' : '每档列出先满足条件的渠道。'}
          </>
        ) : (
          <>
            {receipt.route}
            {receipt.at !== null ? ' · ' + clockLabel(receipt.at) + ' 确认' : '，四档不起算'}。
          </>
        )}
        <span>差额按候选价减原始报价计算，单位元。</span>
      </p>
      {plan.proof && <ClockCheck input={input} book={book} choice={choice} />}
      <div className="book-lines" key={choice}>
        <div className="book-grid book-caption">
          <span>情景</span>
          <span>起算</span>
          <span>首条可用</span>
          <span>{field}（元）</span>
          <span>差额（元）</span>
        </div>
        {rows.map(row => (
          <FindingRow key={row.label} row={row} precision={book.precision} baseline={rows[0].price} />
        ))}
      </div>
      <p className="online-note">
        展开有箭头的行可查看四个时刻和排除原因。仅比较文件中的候选报价，未核实来源或送达凭证，不能当作成交。
      </p>
    </section>
  )
}

const fields = [
  ['start', '生效时刻', '09:30:00'],
  ['stop', '失效时刻', '09:55:00'],
  ['limit', '限价（元）', '20.50'],
  ['phone', '手机送达', '未证实留空'],
  ['email', '邮件送达', '未证实留空'],
  ['seen', '本人查看', '可选'],
] as const

const proofFields = [
  ['phone', '手机获证', '未获证留空'],
  ['email', '邮件获证', '未获证留空'],
  ['asOf', '观察时点', '留空看全日'],
] as const

function BookForm({ book, example }: { book: BookDay; example: boolean }) {
  const [draft, setDraft] = useState<PlanText>(example ? samplePlan : blank)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState(() => (example ? replayBook(book, samplePlan, 'first') : null))
  function compare(input: PlanText) {
    setError('')
    try {
      setResult(replayBook(book, input, 'first'))
      setRevision(value => value + 1)
    } catch (e) {
      setResult(null)
      setError(e instanceof BookError ? e.message : '参数未通过检查，请重新填写。')
    }
  }
  const proof = draft.proof
  function edit(change: Partial<PlanText>) {
    setDraft(prev => ({ ...prev, ...change }))
    setError('')
    setResult(null)
  }
  return (
    <>
      <form
        autoComplete="off"
        className="book-form"
        onSubmit={event => {
          event.preventDefault()
          compare(draft)
        }}
      >
        <div className="book-head">
          <strong>
            {example ? '虚构样例' : '自选盘口'} · {book.symbol} · {book.date} ·{' '}
            {count(book.items.length)} 条
          </strong>
          <Segmented
            label="模拟方向"
            value={draft.side}
            onChange={side => edit({ side })}
            options={[
              ['buy', '买入看卖一'],
              ['sell', '卖出看买一'],
            ]}
          />
        </div>
        <p>
          手填同一版计划的北京时间，格式 HH:MM:SS。仅填写已确认的送达时刻。本人查看单列，不替代回执。
        </p>
        <div className="book-fields">
          {fields.map(([key, title, hint]) => (
            <label key={key}>
              {title}
              <input
                value={draft[key]}
                type="text"
                spellCheck={false}
                autoComplete="off"
                inputMode={key === 'limit' ? 'decimal' : 'text'}
                maxLength={32}
                placeholder={hint}
                onChange={event => edit({ [key]: event.target.value })}
              />
            </label>
          ))}
        </div>
        <div className="book-head">
          <label className="book-switch">
            <input
              type="checkbox"
              checked={!!proof}
              onChange={event =>
                edit({ proof: event.target.checked ? { phone: '', email: '', asOf: '' } : undefined })
              }
            />
            区分送达与获证
          </label>
          {example && (
            <button
              className="button"
              type="button"
              onClick={() => {
                const sample = { ...samplePlan, proof: lateProof }
                setDraft(sample)
                compare(sample)
              }}
            >
              试用迟到证明
            </button>
          )}
        </div>
        {proof && (
          <>
            <p>
              获证指拿到本次送达证明的时间。每路等到送达后的等待期结束，且已获证，才看后续报价。观察时点只计至该秒整点。取消勾选会清空下列时刻。
            </p>
            <div className="book-fields">
              {proofFields.map(([key, title, hint]) => (
                <label key={key}>
                  {title}
                  <input
                    type="text"
                    value={proof[key]}
                    spellCheck={false}
                    autoComplete="off"
                    maxLength={32}
                    placeholder={hint}
                    onChange={event => edit({ proof: { ...proof, [key]: event.target.value } })}
                  />
                </label>
              ))}
            </div>
          </>
        )}
        <div className="quote-file-actions">
          <button className="button primary" type="submit">
            核对等待时间
          </button>
          <span>仅在本机临时复盘，不发送提醒或委托。</span>
        </div>
        {error && (
          <p className="warning" role="alert">
            {error}
          </p>
        )}
      </form>
      {result && <Results key={revision} book={book} input={draft} initial={result} />}
    </>
  )
}

export default function BookReview() {
  const picker = useRef<HTMLInputElement>(null)
  const first = useRef<HTMLButtonElement>(null)
  const generation = useRef(0)
  const [selection, setSelection] = useState<{ book: BookDay; example: boolean; id: number } | null>(
    null,
  )
  const [reading, setReading] = useState(false)
  const [problem, setProblem] = useState('')
  useLayoutEffect(
    () => () => {
      generation.current++
    },
    [],
  )
  function clear() {
    generation.current++
    setReading(false)
    setSelection(null)
    setProblem('')
  }
  async function inspect(file: File | null) {
    clear()
    const id = generation.current
    const active = () => generation.current === id
    setReading(true)
    try {
      const book = file
        ? await readBook(file, active)
        : await parseBook(
            new TextEncoder().encode(template),
            Date.parse('2026-03-28T00:00:00+08:00'),
            active,
          )
      if (active() && book) setSelection({ book, example: !file, id })
    } catch (e) {
      if (active())
        setProblem(e instanceof BookError ? e.message : '文件无法读取。请检查格式后重新选择。')
    } finally {
      if (active()) setReading(false)
    }
  }
  return (
    <section className="book-tool" aria-label="历史盘口与提醒延迟">
      <div className="quote-file-actions">
        <input
          hidden
          ref={picker}
          type="file"
          accept=".csv"
          aria-label="历史盘口 CSV"
          onChange={e => {
            const file = e.target.files?.item(0)
            e.target.value = ''
            if (file) void inspect(file)
          }}
        />
        <button className="button" ref={first} type="button" onClick={() => picker.current?.click()}>
          <FileUp size={15} />
          选择盘口文件
        </button>
        <button className="button" type="button" onClick={() => void inspect(null)}>
          试用 B 队样例
        </button>
        {(reading || selection || problem) && (
          <button
            className="link"
            type="button"
            onClick={() => {
              clear()
              first.current?.focus()
            }}
          >
            清除盘口与手记
          </button>
        )}
      </div>
      {reading && <p role="status">正在本机核对盘口…</p>}
      {problem && (
        <p role="alert" className="warning">
          {problem}
        </p>
      )}
      {selection && <BookForm book={selection.book} example={selection.example} key={selection.id} />}
      <Guide />
    </section>
  )
}
