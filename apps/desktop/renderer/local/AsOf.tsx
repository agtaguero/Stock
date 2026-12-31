import { useState } from 'react'
import { Clock3 } from 'lucide-react'
import type { AsOfReport, LocalEdition } from '@stock/contracts'
import { problem, sources, stamp, yuan } from './values'
import './as-of.css'

const match = {
  matches: '与上日一致',
  different: '与上日不同',
  missing: '文件未提供',
  unpaired: '缺少对照日',
}

function Snapshot({ report }: { report: AsOfReport }) {
  const [offset, seek] = useState(0)
  const rows = report.days
  const step = 12
  const shown = rows.slice(offset, offset + step)
  return (
    <section className="asof-result" aria-label="时点核对结果">
      <div role="status">
        <strong>{report.symbol}</strong> · {sources[report.source]} ·{' '}
        {report.version ? '截至版本 #' + report.version : '当时还没有可见版本'} · 已见 {rows.length} 日 ·
        缺口 {report.gaps.length} 日
      </div>
      <p className="muted">
        上海时间 {report.asOf.replace('T', ' ').replace('+08:00', '')} · {report.start} 至 {report.end}
      </p>
      {report.gaps.length > 0 && (
        <details>
          <summary>查看缺口日期</summary>
          <p>可能有停牌、尚未上市或尚未收录的日期。仅凭文件无法判断具体原因。</p>
          <p className="asof-gaps">{report.gaps.join('　')}</p>
        </details>
      )}
      {shown.length > 0 && (
        <>
          <div className="local-table" tabIndex={0} role="region" aria-label="按日核对版本与前收">
            <table>
              <caption>按交易日从早到晚。展开日期可核对文件接收、校验与保存时刻。</caption>
              <thead>
                <tr>
                  <th scope="col">交易日</th>
                  <th scope="col">版本</th>
                  <th scope="col">收盘（元）</th>
                  <th scope="col">文件前收（元）</th>
                  <th scope="col">与前一交易日收盘比较</th>
                </tr>
              </thead>
              <tbody>
                {shown.map(row => (
                  <tr key={row.day}>
                    <td>
                      <details>
                        <summary>{row.day}</summary>
                        <p>接收 {stamp(row.received)}</p>
                        <p>校验 {stamp(row.checked)}</p>
                        <p>保存 {stamp(row.committed)}</p>
                        <p>{row.basis === 'declared-raw' ? '文件标注未复权' : '日线格式约定未复权'}</p>
                        <p>{row.status === 'file-trading' ? '文件标注有交易' : '未确认交易状态'}</p>
                      </details>
                    </td>
                    <td>#{row.version}</td>
                    <td>{yuan(row.closeFen)}</td>
                    <td>{yuan(row.referenceFen)}</td>
                    <td className={row.reference === 'different' ? 'warning' : ''}>
                      {match[row.reference]}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > step && (
            <div className="local-actions">
              <button
                type="button"
                className="link"
                disabled={!offset}
                onClick={() => seek(offset - step)}
              >
                前 12 日
              </button>
              <span>
                {offset + 1}–{offset + shown.length} / {rows.length} 日
              </span>
              <button
                type="button"
                className="link"
                disabled={offset + step >= rows.length}
                onClick={() => seek(offset + step)}
              >
                后 12 日
              </button>
            </div>
          )}
          <p className="muted">除权等情况可能导致前收不同。未用相邻收盘价补齐缺项。</p>
        </>
      )}
      <details>
        <summary>核对快照编号</summary>
        <code>{report.digest}</code>
        <p className="muted">同一来源、标的、区间、可见时刻及版本下，可用此编号复查输入是否一致。</p>
      </details>
    </section>
  )
}

type Props = {
  current: LocalEdition
  symbol: string
  start: string
  end: string
  versions: LocalEdition[]
}

export function AsOf({ current, symbol, start, end, versions }: Props) {
  const [first, setFirst] = useState(start)
  const [last, setLast] = useState(end)
  const [ceiling, select] = useState(String(current.id))
  const [at, change] = useState(current.committed.slice(0, 19))
  const [result, show] = useState<AsOfReport>()
  const [pending, mark] = useState(false)
  const [message, warn] = useState('')
  const list = versions.filter(e => e.summary.source === current.summary.source && e.id <= current.id)
  function reset() {
    show(undefined)
    warn('')
  }
  async function check() {
    if (pending) return
    mark(true)
    reset()
    try {
      const custom = ceiling === 'time'
      const report = await window.guanchao.dailyAsOf({
        version: custom ? current.id : Number(ceiling),
        symbol,
        start: first,
        end: last,
        knownAt: custom ? at + (at.length === 16 ? ':00' : '') + '+08:00' : undefined,
      })
      if (
        report.symbol !== symbol ||
        report.scope !== 'local-review' ||
        report.start !== first ||
        report.end !== last ||
        report.source !== current.summary.source ||
        (!custom && report.version !== Number(ceiling))
      )
        throw Error('记录与本次查询不符，请重新核对')
      show(report)
    } catch (error) {
      warn(problem(error))
    } finally {
      mark(false)
    }
  }
  return (
    <details className="asof">
      <summary>
        <Clock3 size={15} aria-hidden /> 核对当时可见的数据
      </summary>
      <p className="muted">
        只查 {symbol} 在本机保存的{sources[current.summary.source]}
        日线。文件中的交易日与本机实际看到它的日期可能相隔很久。
      </p>
      <form
        onSubmit={e => {
          e.preventDefault()
          void check()
        }}
        onChange={reset}
      >
        <label>
          起始交易日
          <input
            type="date"
            value={first}
            required
            disabled={pending}
            onChange={e => setFirst(e.target.value)}
          />
        </label>
        <label>
          结束交易日
          <input
            type="date"
            value={last}
            required
            disabled={pending}
            onChange={e => setLast(e.target.value)}
          />
        </label>
        <label>
          可见时点
          <select disabled={pending} value={ceiling} onChange={e => select(e.target.value)}>
            {list.map(e => (
              <option key={e.id} value={e.id}>
                #{e.id} · {stamp(e.committed)} 保存时
              </option>
            ))}
            <option value="time">更早的上海时间</option>
          </select>
        </label>
        {ceiling === 'time' && (
          <label>
            上海时间
            <input
              type="datetime-local"
              step={1}
              required
              disabled={pending}
              value={at}
              onChange={e => change(e.target.value)}
            />
          </label>
        )}
        <button type="submit" className="button" disabled={pending}>
          {pending ? '读取中…' : '核对快照'}
        </button>
      </form>
      <p className="muted">
        区间最多 366 个自然日，截止时刻不晚于本版保存时间。仅供本机复查，不用于模拟撮合或提醒。
      </p>
      {message && (
        <p className="warning" role="alert">
          {message}
        </p>
      )}
      {result && <Snapshot report={result} />}
    </details>
  )
}
