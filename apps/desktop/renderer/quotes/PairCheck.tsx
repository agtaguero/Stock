import { useLayoutEffect, useRef, useState } from 'react'
import { FileUp } from 'lucide-react'
import type { QuotePairReport } from '@stock/contracts'
import { problem } from '../local/values'
import { count } from './DayChart'
import { checkQuoteFile } from './fileReport'
import { inspectPair, pairReasons } from './pairReport'

function Causes({ entries }: { entries: QuotePairReport['issues'] }) {
  return (
    <dl>
      {entries.map(([key, n]) => (
        <div key={key}>
          <dt>{pairReasons[key]}</dt>
          <dd>{count(n)}</dd>
        </div>
      ))}
    </dl>
  )
}

function FileFacts({ side, data }: { side: string; data: QuotePairReport['left'] }) {
  return (
    <details>
      <summary>
        文件 {side} · {count(data.rows)} 行，{count(data.events)} 个事件可定位
      </summary>
      {data.issues.length ? <Causes entries={data.issues} /> : <p>未发现单份文件问题。</p>}
      <ul>
        {data.examples.map(([line, reasons]) => (
          <li key={line}>
            第 {line} 行　{reasons.map(k => pairReasons[k]).join('、')}
          </li>
        ))}
      </ul>
    </details>
  )
}

function PairResult({ data }: { data: QuotePairReport }) {
  return (
    <section aria-label="同刻核对结果" className="quote-file-result quote-pair-result">
      <div className="quote-file-actions">
        <strong role="status">
          {data.mode === 'synthetic' ? '虚构样例' : '本机文件'} · {count(data.aligned)} 对同刻记录
        </strong>
        <span>可用截止 {data.cutoff.replace('T', ' ').slice(0, -6)}（上海时间）</span>
      </div>
      <dl>
        <div>
          <dt>可比价格相同</dt>
          <dd>{count(data.price_matches)} 对</dd>
        </div>
        <div>
          <dt>可比价格冲突</dt>
          <dd>{count(data.price_conflicts)} 对</dd>
        </div>
        <div>
          <dt>同刻不可比</dt>
          <dd>{count(data.incomparable)} 对</dd>
        </div>
        <div>
          <dt>未配对事件</dt>
          <dd>
            A {count(data.only_left)} · B {count(data.only_right)}
          </dd>
        </div>
      </dl>
      {!data.aligned && <p>没有共同事件。检查时间精度、个股、交易日及可用截止，不用邻近时刻补配。</p>}
      {data.examples.length > 0 && (
        <details open>
          <summary>差异行号 · {data.examples.length} 例</summary>
          <ul>
            {data.examples.map(([a, b, keys]) => (
              <li key={String(a) + '/' + b}>
                A {a ?? '—'}　B {b ?? '—'}　{keys.map(k => pairReasons[k]).join('、')}
              </li>
            ))}
          </ul>
        </details>
      )}
      {!!data.issues.length && (
        <details>
          <summary>各类差异次数</summary>
          <Causes entries={data.issues} />
        </details>
      )}
      <FileFacts side="A" data={data.left} />
      <FileFacts side="B" data={data.right} />
      <p className="online-note">
        表头为第 1
        行，横线表示缺少对应记录。每组最多列六例，同一记录可有多个原因。来源独立性和使用许可尚未验证，不计入正式盘中观察。
      </p>
    </section>
  )
}

type Task = { current: boolean }
type Selection = [File | null, File | null]

export function PairCheck() {
  const [files, setFiles] = useState<Selection>([null, null])
  const [cutoff, setCutoff] = useState('')
  const [report, setReport] = useState<QuotePairReport | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const running = useRef<Task | null>(null)
  const selectors = useRef<(HTMLInputElement | null)[]>([])
  const first = useRef<HTMLButtonElement>(null)
  function retire() {
    const previous = running.current
    if (previous) previous.current = false
    running.current = null
  }
  useLayoutEffect(() => retire, [])

  function resetReport() {
    retire()
    setError('')
    setBusy(false)
    setReport(null)
  }
  function choose(i: number, file: File) {
    resetReport()
    const pair: Selection = [...files]
    try {
      checkQuoteFile(file)
      pair[i] = file
    } catch (err) {
      pair[i] = null
      setError(problem(err))
    }
    setFiles(pair)
  }
  async function compare(pair: [File, File] | null) {
    if (running.current) return
    resetReport()
    setBusy(true)
    const task = { current: true }
    running.current = task
    try {
      const result = await inspectPair(pair, cutoff, task)
      if (task.current && result) setReport(result)
    } catch (err) {
      if (task.current) setError(problem(err))
    } finally {
      if (task.current) {
        running.current = null
        setBusy(false)
      }
    }
  }
  const [a, b] = files
  return (
    <div className="quote-pair">
      <p>同一股票、同一交易日、同一成交时刻才配对。每份限一个来源、4 MiB 和 20,000 行。</p>
      <div className="quote-pair-fields">
        {(['A', 'B'] as const).map((side, i) => {
          const file = files[i]
          return (
            <div className="quote-file-actions" key={side}>
              <input
                type="file"
                hidden
                accept=".csv"
                aria-label={'本机行情 CSV ' + side}
                ref={el => {
                  selectors.current[i] = el
                }}
                onChange={event => {
                  const value = event.target.files?.[0]
                  event.target.value = ''
                  if (value) choose(i, value)
                }}
              />
              <button
                type="button"
                className="button"
                ref={i === 0 ? first : undefined}
                onClick={() => selectors.current[i]?.click()}
              >
                <FileUp size={15} />
                {file ? '更换' : '选择'}文件 {side}
              </button>
              <span>{file ? '已选 ' + count(file.size) + ' 字节' : '未选择'}</span>
            </div>
          )
        })}
      </div>
      <label className="quote-pair-cutoff">
        可用截止（上海时间，选填）
        <input
          type="text"
          spellCheck={false}
          autoComplete="off"
          maxLength={26}
          value={cutoff}
          onChange={event => {
            resetReport()
            setCutoff(event.target.value)
          }}
          placeholder="2026-02-26 10:01:00"
        />
      </label>
      <p className="online-note">
        仅纳入采集端声明在截止时刻或之前可用的记录，留空按本机收齐时间。可填至微秒。缺时序或有修订的记录单列。
      </p>
      <div className="quote-file-actions">
        <button
          type="button"
          className="button primary"
          disabled={!a || !b || busy}
          onClick={() => {
            if (a && b) void compare([a, b])
          }}
        >
          核对两份文件
        </button>
        {!a && !b && !cutoff && (
          <button type="button" className="button" disabled={busy} onClick={() => void compare(null)}>
            试用虚构样例
          </button>
        )}
        {(a || b || cutoff || report || error || busy) && (
          <button
            type="button"
            className="link"
            onClick={() => {
              resetReport()
              setFiles([null, null])
              setCutoff('')
              first.current?.focus()
            }}
          >
            清除文件和结果
          </button>
        )}
      </div>
      {busy && (
        <p role="status" className="local-info">
          正在本机核对同刻记录…
        </p>
      )}
      {error && (
        <p role="alert" className="warning local-info">
          {error}
        </p>
      )}
      {report && <PairResult data={report} />}
      <details>
        <summary>两份 CSV 的补充字段</summary>
        <p>
          使用下方模板。每份文件的来源标记须一致。可另加 scope 和 revision 列。范围填 local 或
          common，缺列按 local，私人或未知范围排除。版次填一至九位正整数，缺列时同刻异值不能合并。
        </p>
      </details>
    </div>
  )
}
