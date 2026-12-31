import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react'
import { FileUp } from 'lucide-react'
import { shanghaiStamp, type QuoteEvidence } from '@stock/contracts'
import { Segmented } from '@stock/ui'
import { PairCheck } from './PairCheck'
import { useJob } from '../local/useJob'
import { count } from './DayChart'
import { inspectLocalFile, reasons } from './fileReport'
import template from './quote-template.csv?raw'

const FreshnessReview = lazy(() =>
  import('./FreshnessReview').catch(() => ({
    default: () => <p role="alert">未能载入时效检查，请检查本机安装包。</p>,
  })),
)

const BookReview = lazy(() =>
  import('./BookReview').catch(() => ({
    default: () => <p role="alert">未能载入盘口复核，请检查本机安装包。</p>,
  })),
)

function Guide() {
  const field = useRef<HTMLTextAreaElement>(null)
  return (
    <details className="quote-file-guide">
      <summary>查看 CSV 模板和字段说明</summary>
      <p>示例价格和时刻均为虚构。第二行数据故意缺少成交时刻和昨收基准，个股状态未知。</p>
      <textarea
        ref={field}
        readOnly
        spellCheck={false}
        rows={5}
        value={template}
        aria-label="虚构行情 CSV 模板"
      />
      <div className="quote-file-actions">
        <button
          type="button"
          className="button"
          onClick={() => {
            field.current?.focus()
            field.current?.select()
          }}
        >
          全选模板
        </button>
        <span>按 Ctrl + C 复制，另存为 UTF-8 或 GB18030。</span>
      </div>
      <ul>
        <li>来源用 SRC 加两至四位数字区分。代码保留市场后缀，交易日按北京时间填写。</li>
        <li>
          成交、发布、采集端接收和可用时刻依次填写，精确到秒或更细，时区用 +08:00 或 Z。缺失值留空。
        </li>
        <li>
          现价、昨收基准均为正整数分。交易和停牌填 trading、halted。原始价、前复权、后复权填
          raw、qfq、hfq。状态或口径未知填 unknown。
        </li>
      </ul>
    </details>
  )
}

function Result({ data, clear }: { data: QuoteEvidence; clear: () => void }) {
  const missing = data.rows - data.complete_rows
  const delay = data.max_reported_delay_us
  return (
    <section className="quote-file-result" aria-label="行情文件核对结果">
      <div className="quote-file-actions">
        <strong role="status">
          {count(data.rows)} 行中 {count(data.complete_rows)} 行字段齐全
          {missing ? '，' + count(missing) + ' 行待核' : '，核对完成'}
        </strong>
        <button type="button" className="link" onClick={clear}>
          清除核对结果
        </button>
      </div>
      <p>
        {count(data.symbols)} 只股票 · {count(data.sources)} 个来源标记 · 文件声明的最大延迟{' '}
        {delay === null ? '待核' : count(delay / 1000) + ' 毫秒'}
      </p>
      {missing > 0 && (
        <>
          <dl>
            {data.issues.map(([key, n]) => (
              <div key={key}>
                <dt>{reasons[key]}</dt>
                <dd>{count(n)} 行</dd>
              </div>
            ))}
          </dl>
          <details>
            <summary>查看问题行号 · {data.examples.length} 例</summary>
            <p>表头为第 1 行。一行可有多项问题，最多显示六例。</p>
            <ul>
              {data.examples.map(([line, keys]) => (
                <li key={line}>
                  第 {line} 行　{keys.map(key => reasons[key]).join('、')}
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
      <p className="online-note">
        本机接收 {shanghaiStamp(Date.parse(data.file_received_at))}，校验完成{' '}
        {shanghaiStamp(Date.parse(data.file_checked_at))}（北京时间）。
        延迟只统计字段齐全行中，从成交到原采集端可用的时间差。未独立验证来源和时钟。
      </p>
    </section>
  )
}

function FileCheck() {
  const { busy, status, run } = useJob()
  const picker = useRef<HTMLInputElement>(null)
  const choose = useRef<HTMLButtonElement>(null)
  const alive = useRef(false)
  const [report, setReport] = useState<QuoteEvidence | null>(null)
  useLayoutEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  return (
    <>
      <div className="quote-file-actions">
        <input
          ref={picker}
          hidden
          type="file"
          accept=".csv"
          aria-label="本机行情 CSV"
          onChange={event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (!file) return
            void run('正在本机核对行情文件…', async () => {
              setReport(null)
              const result = await inspectLocalFile(file, alive)
              if (result) setReport(result)
            })
          }}
        />
        <button
          ref={choose}
          type="button"
          className="button"
          disabled={busy}
          onClick={() => picker.current?.click()}
        >
          <FileUp size={15} />
          {report ? '重新选择行情文件' : '选择行情文件'}
        </button>
        <span>最多 4 MiB、20,000 行数据</span>
      </div>
      {status}
      {report && (
        <Result
          data={report}
          clear={() => {
            setReport(null)
            choose.current?.focus()
          }}
        />
      )}
    </>
  )
}

function FileTools() {
  const [mode, setMode] = useState<'one' | 'pair' | 'book' | 'freshness'>('one')
  return (
    <div className="quote-file-body">
      <Segmented
        label="核对方式"
        value={mode}
        onChange={setMode}
        options={[
          ['one', '单份检查'],
          ['pair', '两份同刻核对'],
          ['freshness', '盘中时效'],
          ['book', '盘口与提醒延迟'],
        ]}
      />
      <p>
        仅选择有权使用的沪深行情
        CSV，先移除账户、凭据、委托和持仓。文件只在本机核对，与上方报价分开，不保存、不发给行情源或模型。
      </p>
      {mode === 'freshness' ? (
        <Suspense fallback={<p role="status">正在载入时效检查…</p>}>
          <FreshnessReview />
        </Suspense>
      ) : mode === 'book' ? (
        <>
          <p>
            仅限一个已结束的交易日，一只股票的原价买一和卖一。最新价与日线无法用于等待复核。文件上限 4
            MiB、20,000 行。
          </p>
          <Suspense fallback={<p role="status">正在载入盘口复核…</p>}>
            <BookReview />
          </Suspense>
        </>
      ) : (
        <>
          {mode === 'one' ? <FileCheck /> : <PairCheck />}
          <Guide />
        </>
      )}
      <p className="online-note">
        仅核对文件中的证据，不触发提醒、模型调用或模拟撮合。收起或切换核对方式即清除文件和结果。
      </p>
    </div>
  )
}

// Native <details> can merge rapid close/open notifications into one toggle.
// Track each activation and start a fresh FileCheck even if React batches both.
export function LocalQuoteCheck() {
  const [visit, setVisit] = useState({ open: false, generation: 0 })
  return (
    <details
      className="quote-file"
      open={visit.open}
      onToggle={event => {
        if (event.target !== event.currentTarget) return
        // Also handle expansion by browser accessibility and find-in-page actions.
        const open = event.currentTarget.open
        setVisit(prev => (prev.open === open ? prev : { open, generation: prev.generation + 1 }))
      }}
    >
      <summary
        onClick={event => {
          event.preventDefault()
          setVisit(prev => ({ open: !prev.open, generation: prev.generation + 1 }))
        }}
      >
        核对行情文件 <span>仅本机 · 时刻、昨收、状态与复权</span>
      </summary>
      {visit.open && <FileTools key={visit.generation} />}
    </details>
  )
}
