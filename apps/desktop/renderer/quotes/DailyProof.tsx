import { useRef, useState } from 'react'
import { FileUp } from 'lucide-react'
import { shanghaiStamp, type OnlineQuote } from '@stock/contracts'
import {
  checkDailyProof,
  DailyProofError,
  dailyProofHeader,
  dailyProofLimit,
  price4,
} from './dailyProof'

type Receipt = { digest: string; readAt: number; report: ReturnType<typeof checkDailyProof> }

function Findings({ receipt, quote }: { receipt: Receipt; quote: OnlineQuote }) {
  const { report: r, digest, readAt } = receipt
  const [showAll, setAll] = useState(false)
  const [focus, setFocus] = useState(false)
  const rows = r.rows.filter(row => {
    if (focus)
      return row.file && (row.file.halted || row.differing.length || row.delta !== 0 || !row.online)
    return showAll || row.file
  })
  return (
    <section aria-label="前收和交易状态结果">
      <div className="basis-totals" role="status">
        <span>
          前收有差{' '}
          <b>
            {r.changed} / {r.eligible}
          </b>
        </span>
        <span>
          文件标停牌 <b>{r.halted}</b>
        </span>
        <span>
          四价不同{' '}
          <b>
            {r.different} / {r.different + r.same}
          </b>
        </span>
        <span>
          停牌冲突 <b>{r.conflicts}</b>
        </span>
      </div>
      <p className="online-note">
        {quote.symbol} · {r.start} 至 {r.end}，文件覆盖 {r.files} / {r.rows.length}{' '}
        个开市日。前收按相邻两日都标交易、且提供前收的记录比较。四价只对照两边都有价格且文件标交易的日期。
      </p>
      {r.conflicts > 0 && (
        <p className="online-notice">
          文件标为停牌，在线却有成交量、金额或日内价差。请核实日期、版本与来源。
        </p>
      )}
      {(quote.stale || quote.degraded) && (
        <p className="online-notice">在线原价使用旧缓存或服务已降级。</p>
      )}
      <div className="basis-controls">
        <label>
          <input
            type="checkbox"
            checked={focus}
            onChange={e => {
              setFocus(e.target.checked)
              setAll(false)
            }}
          />
          只看文件中的异常和待核项
        </label>
        <label>
          <input
            type="checkbox"
            checked={showAll}
            disabled={focus}
            onChange={e => setAll(e.target.checked)}
          />
          包括文件缺行日
        </label>
      </div>
      {rows.length ? (
        <div tabIndex={0} role="region" aria-label="按开市日核对文件，单位元" className="online-table">
          <table aria-label="昨收与交易状态逐日核对">
            <thead>
              <tr>
                {[
                  '交易日',
                  '文件前收',
                  '上日文件收盘',
                  '前收差额',
                  '文件收盘',
                  '文件涨跌',
                  '在线收盘',
                  '四价核对',
                  '前收核对',
                  '文件状态',
                ].map(k => (
                  <th key={k} scope="col">
                    {k}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(
                ({
                  date,
                  file,
                  priorDay,
                  priorClose,
                  delta,
                  online,
                  rate,
                  differing,
                  conflict,
                  result,
                  reason,
                }) => (
                  <tr key={date}>
                    <th scope="row">
                      {date}
                      {file && <small className="proof-line">第 {file.line} 行</small>}
                    </th>
                    <td data-price="文件前收">{price4(file?.pre)}</td>
                    <td data-price="上日文件收盘" title={priorDay ?? undefined}>
                      {price4(priorClose)}
                    </td>
                    <td data-price="前收差额" className={delta ? 'warning' : ''}>
                      {price4(delta, true)}
                    </td>
                    <td data-price="文件收盘">{price4(file && !file.halted ? file.last : null)}</td>
                    <td data-price="文件涨跌">{rate}</td>
                    <td data-price="在线收盘">{price4(online?.last)}</td>
                    <td data-change="" className={conflict || differing.length ? 'warning' : ''}>
                      {result}
                    </td>
                    <td data-price="前收核对">{reason}</td>
                    <td data-price="文件状态">{file ? (file.halted ? '停牌' : '交易') : '—'}</td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <p>文件覆盖日没有符合筛选条件的记录。</p>
      )}
      <details className="quote-proof">
        <summary>核对文件编号、范围和公式</summary>
        <p>BaoStock 日线格式 · 本机读取 {shanghaiStamp(readAt)}（北京） · SHA-256</p>
        <code>{digest}</code>
        <p>
          原价请求日 {r.before}，排除当日及以后 {r.skipped} 条在线记录。文件另有 {r.excluded}{' '}
          条在显示范围之外。首日可与文件里的前一开市日比较。
        </p>
        <p>
          前收差额 = 文件前收 − 上日文件收盘。文件涨跌 =（文件收盘 − 文件前收）÷
          文件前收，显示到百分数小数点后两位。停牌行的占位价不参与计算。价格单位为元。
        </p>
      </details>
      <p className="online-note">
        仅按文件标注核对。前收有差时请另查除权除息公告或数据更正。缺行不能确认停牌。没有成交、发布或当时可用时刻，不能据此判断盘中可交易性。
      </p>
    </section>
  )
}

export function DailyProof({ quote }: { quote: OnlineQuote }) {
  const picker = useRef<HTMLInputElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const generation = useRef(0)
  const [pending, mark] = useState(false)
  const [error, warn] = useState('')
  const [receipt, setReceipt] = useState<Receipt>()
  function clear() {
    generation.current++
    setReceipt(undefined)
    warn('')
    mark(false)
  }
  async function inspect(file: File) {
    clear()
    const id = generation.current
    mark(true)
    try {
      if (!file.size || file.size > dailyProofLimit || !/\.csv$/i.test(file.name))
        throw new DailyProofError('请选择 256 KiB 以内的非空日线 CSV。')
      const raw = await file.arrayBuffer()
      if (id !== generation.current) return
      if (raw.byteLength !== file.size) throw new DailyProofError('日线表读取不完整。')
      const report = checkDailyProof(quote, new Uint8Array(raw))
      const bytes = await crypto.subtle.digest('SHA-256', raw)
      const digest = Array.from(new Uint8Array(bytes), v => v.toString(16).padStart(2, '0')).join('')
      const readAt = Date.now()
      if (readAt < quote.evidence.checkedAt) throw new DailyProofError('本机时钟倒退，无法核对日线表。')
      if (id === generation.current) setReceipt({ report, digest, readAt })
    } catch (err) {
      if (id === generation.current)
        warn(err instanceof DailyProofError ? err.message : '读取失败，请检查日线表。')
    } finally {
      if (id === generation.current) mark(false)
    }
  }
  return (
    <section className="file-factors" aria-label="直接核对前收和状态">
      <div className="basis-load">
        <div>
          <strong>核对文件前收与交易状态</strong>
          <p className="online-note">
            直接选 {quote.symbol} 的 BaoStock 不复权日线
            CSV，可保留停牌标记。只在本窗口读取，不入库、不上传。
          </p>
        </div>
        <input
          type="file"
          ref={picker}
          hidden
          accept=".csv"
          aria-label="核对前收和状态的日线 CSV"
          onChange={e => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void inspect(file)
          }}
        />
        <button type="button" className="button" ref={button} onClick={() => picker.current?.click()}>
          <FileUp size={15} aria-hidden />
          {receipt ? '重选日线表' : '选择日线表'}
        </button>
        {(pending || error || receipt) && (
          <button
            type="button"
            className="link"
            onClick={() => {
              clear()
              button.current?.focus()
            }}
          >
            清除日线表
          </button>
        )}
      </div>
      <details className="quote-proof">
        <summary>查看日线表头和要求</summary>
        <code>{dailyProofHeader}</code>
        <p>
          只用你有权核对的文件。UTF-8 编码，最多 512 行数据、256 KiB。不含行索引，日期用
          YYYY-MM-DD，代码如 sh.600667。日期限已核实的 2025 至 2027 年开市日，须早于原价请求日。
        </p>
        <p>
          价格以元计，最多四位小数。volume 为股数，adjustflag 填 3，tradestatus 交易填 1、停牌填
          0。preclose 可留空。另支持标准日线的金额、换手、涨跌幅、估值和 ST
          列，附加列不会用来补价格或状态。
        </p>
      </details>
      {pending && <p role="status">正在读取日线表…</p>}
      {error && <p role="alert">{error}</p>}
      {receipt && <Findings key={receipt.digest} receipt={receipt} quote={quote} />}
    </section>
  )
}
