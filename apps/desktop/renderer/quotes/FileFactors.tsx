import { useRef, useState } from 'react'
import { FileUp } from 'lucide-react'
import { shanghaiStamp, type AdjustedHistory, type OnlineQuote } from '@stock/contracts'
import { evaluateFactors, FactorError, factorLimit, factorHeader } from './factors'
import { priceText } from './basis'

type Props = { quote: OnlineQuote; history?: AdjustedHistory }
type Result = { digest: string; readAt: number; report: ReturnType<typeof evaluateFactors> }
export function FileFactors({ quote, history }: Props) {
  const element = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState(false)
  const [error, warn] = useState('')
  const [result, show] = useState<Result>()
  const [only, filter] = useState(false)
  const ticket = useRef(0)
  function clear() {
    ticket.current++
    show(undefined)
    warn('')
    filter(false)
    setPending(false)
  }
  async function apply(file: File) {
    clear()
    const id = ticket.current
    setPending(true)
    try {
      if (!file.size || file.size > factorLimit || !/\.csv$/i.test(file.name))
        throw new FactorError('请选择 128 KiB 以内的非空 CSV。')
      const data = await file.arrayBuffer()
      if (data.byteLength !== file.size) throw new FactorError('读取不完整，请重选因子表。')
      const report = evaluateFactors(quote, new Uint8Array(data), history)
      const hash = await crypto.subtle.digest('SHA-256', data)
      const digest = Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, '0')).join('')
      const readAt = Date.now()
      if (readAt < (history?.checkedAt ?? quote.evidence.checkedAt))
        throw new FactorError('本机时钟倒退，无法核对因子。')
      if (id === ticket.current) show({ report, digest, readAt })
    } catch (reason) {
      if (id === ticket.current)
        warn(reason instanceof FactorError ? reason.message : '无法读取或核对因子文件，请重新选择。')
    } finally {
      if (id === ticket.current) setPending(false)
    }
  }
  const report = result?.report
  const rows = report?.rows.filter(r => !only || r.matches !== true)
  return (
    <section className="file-factors" aria-label="用文件因子复算">
      <div className="basis-load">
        <div>
          <strong>用自己的前复权因子复算</strong>
          <p className="online-note">
            本窗口只读单只股票的因子 CSV。按生效日匹配在线原价，不保存或上传文件。
          </p>
        </div>
        <input
          type="file"
          accept=".csv"
          hidden
          ref={element}
          aria-label="前复权因子 CSV"
          onChange={e => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void apply(file)
          }}
        />
        <button
          className="button"
          type="button"
          disabled={pending}
          onClick={() => element.current?.click()}
        >
          <FileUp size={15} aria-hidden />
          {report ? '重选因子表' : '选择因子表'}
        </button>
        {(report || error || pending) && (
          <button type="button" className="link" onClick={clear}>
            清除因子
          </button>
        )}
      </div>
      <details className="quote-proof">
        <summary>查看因子表头与计算方法</summary>
        <code>{factorHeader}</code>
        <p>
          BaoStock 三列或另带 backAdjustFactor、adjustFactor 的五列。只使用
          foreAdjustFactor。请提供完整同版文件，不含账户或其他字段。
        </p>
        <p>
          代码 {quote.symbol.slice(-2).toLowerCase()}.{quote.symbol.slice(0, 6)}，日期
          YYYY-MM-DD。因子须为正数，最多六位小数。限 UTF-8、128 KiB、512 条。表头算第一行。
        </p>
        <p>
          找交易日当天或之前最近一条因子，乘以在线原价收盘，结果保留到八位小数。缺因子不填
          1。有在线前复权时，按元四舍五入到六位比较。
        </p>
      </details>
      {pending && <p role="status">正在读取因子…</p>}
      {error && <p role="alert">{error}</p>}
      {result && report && rows && (
        <>
          <div className="basis-totals" role="status">
            <span>
              已复算 <b>{report.applied} 日</b>
            </span>
            <span>
              缺因子 <b>{report.rows.length - report.applied} 日</b>
            </span>
            <span>
              可对照 <b>{report.paired} 日</b>
            </span>
            <span>
              六位不同 <b>{report.paired ? report.different + ' 日' : '—'}</b>
            </span>
          </div>
          {!history && (
            <p className="online-note">
              未查询在线前复权。需要比较时，请先到「复权核对」手动查询，再回这里选择因子表。
            </p>
          )}
          {(history?.stale || history?.degraded) && (
            <p className="online-notice">在线前复权使用旧缓存或服务已降级。</p>
          )}
          {!report.lastUnit && (
            <p className="online-notice">
              最后一条前复权因子不为 1，请检查文件是否完整、基准日是否一致。未重新定标。
            </p>
          )}
          {report.uncovered > 0 && (
            <p className="online-note">
              有 {report.uncovered} 个因子日期超出已核实的交易日历，仅排除周末。
            </p>
          )}
          <div className="basis-controls">
            <details className="quote-proof">
              <summary>{report.total} 条因子 · 核对文件编号</summary>
              <p>本机读取 {shanghaiStamp(result.readAt)} · SHA-256</p>
              <code>{result.digest}</code>
            </details>
            {history && (
              <label>
                <input type="checkbox" checked={only} onChange={e => filter(e.target.checked)} />
                只看差异和缺项
              </label>
            )}
          </div>
          {rows.length ? (
            <div className="online-table" tabIndex={0} role="region" aria-label="按生效日复算，单位元">
              <table aria-label="因子复算的收盘价">
                <thead>
                  <tr>
                    {[
                      '交易日',
                      '原价',
                      '前复权因子',
                      '本机复算',
                      '在线前复权',
                      '对照',
                      '生效日',
                      '文件行',
                    ].map(h => (
                      <th key={h} scope="col">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ date, last, factor, service, value, matches }) => (
                    <tr key={date}>
                      <th scope="row">{date}</th>
                      <td>{last.toFixed(2)}</td>
                      <td>{factor?.declared ?? '—'}</td>
                      <td>{value ?? '—'}</td>
                      <td>{service === undefined ? '—' : priceText(service)}</td>
                      <td className={matches === false ? 'warning' : ''}>
                        {!factor
                          ? '缺因子'
                          : matches === null
                            ? '缺对照'
                            : matches
                              ? '六位相同'
                              : '有差异'}
                      </td>
                      <td>{factor?.effective ?? '—'}</td>
                      <td>{factor?.line ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p role="status">{report.rows.length ? '没有差异或缺项。' : '没有早于查询日的在线原价。'}</p>
          )}
          <p className="online-note">
            按文件当前版本事后复算。算法与基准日可能不同，结果不能单独证明公司行为、历史可见性或实际收益。
          </p>
        </>
      )}
    </section>
  )
}
