import { connectionMessage } from './connection'
import { useEffect, useRef, useState } from 'react'
import { Sheet } from '@stock/ui'
import {
  shanghaiStamp,
  type ClosingMarket,
  type ClosingKind,
  type ClosingReply,
  type DailyHistory,
  type QuoteIssue,
} from '@stock/contracts'
import { sessionHint } from './calendar'
import { checkClose, updateIssue } from './closing'
import './closing.css'

type Props = {
  now: number
  cooldown: number
  retryAt: (n: number) => void
  series: DailyHistory[]
  close: () => void
}
type Trade = Extract<ClosingMarket, { kind: 'trade' }>
type Counts = Extract<ClosingMarket, { kind: 'updown' }>
const labels = { trade: '指数与成交额', updown: '涨跌家数' }
const errors: Partial<Record<QuoteIssue, string>> = {
  limit: '查询次数受限，请等冷却结束。',
  busy: '还有另一笔查询在处理。',
  format: '日期、单位或两份表格未通过检查。',
  upstream: '来源暂时没有可用的市场汇总。',
  clock: '本机时钟待核。',
  timeout: '来源响应超时。',
}
function Receipt({ m, now }: { m: ClosingMarket; now: number }) {
  const hint = sessionHint(m.sessionDate, m.checkedAt, now)
  return (
    <>
      <div className="closing-date">
        <strong>
          数据日期 <time>{m.sessionDate}</time>
        </strong>
        <span>来源标注的请求日期 {m.serviceDay ?? '未提供'}</span>
      </div>
      {now < m.checkedAt ? (
        <p className="closing-warn">本机时钟倒退，请重新核对。</p>
      ) : hint.isToday ? (
        <p className="closing-warn">当日汇总，最终收盘状态待核。</p>
      ) : (
        <p className="closing-warn">{hint.notice}</p>
      )}
      {(m.stale || m.degraded) && (
        <p className="closing-warn">
          {[m.stale && '旧缓存', m.degraded && '服务降级'].filter(Boolean).join(' · ')}
        </p>
      )}
      <details>
        <summary>查看来源与本机时钟</summary>
        <p>
          A股数据 API · /v1/market-overview · {m.kind}
          。日期只取服务声明，数值只从结构化表格核对。未提供可核对的成交时刻。
        </p>
        <p>
          北京时间发起 {shanghaiStamp(m.requestedAt)}，收到 {shanghaiStamp(m.receivedAt)}，校验{' '}
          {shanghaiStamp(m.checkedAt)}。{m.cacheSeconds !== null && <>缓存标记 {m.cacheSeconds} 秒。</>}
        </p>
      </details>
    </>
  )
}

function Compare({ m, series, now }: { m: Trade; series: DailyHistory[]; now: number }) {
  const result = checkClose(m, series, now)
  return (
    <details className="closing-check">
      <summary>用已查指数核对 · 不联网</summary>
      {typeof result === 'string' ? (
        <p>{result}</p>
      ) : (
        <>
          <p>
            {result.name} {result.symbol} · {result.period} · 三项中 {result.different}{' '}
            项数值不同。保留原始精度，末位不同也计入。
          </p>
          <div className="closing-deltas" role="list" aria-label="逐项点位差">
            {result.rows.map(r => (
              <div key={r.key} role="listitem">
                <b>{r.key}</b>
                <span>概览 {r.left}</span>
                <span>历史 {r.right}</span>
                <strong>差 {r.delta} 点</strong>
              </div>
            ))}
          </div>
          <p>
            差额按概览减历史计算。TickFlow 历史日线于 {shanghaiStamp(result.requestedAt)}{' '}
            发起。只核对更早的同一交易日，不能据此验证盘中时效或来源独立性。
          </p>
        </>
      )}
    </details>
  )
}

function ClosingPoints({ m }: { m: Trade }) {
  return (
    <>
      <div className="closing-stat">
        两市成交额 <b>{m.turnoverYi}</b> 亿元
      </div>
      <ul className="closing-points" aria-label="指数范围，单位为点">
        {m.indices.map(i => {
          const width = Number(i.high) - Number(i.low)
          const position = width ? (Number(i.close) - Number(i.low)) / width : 0.5
          return (
            <li key={i.name}>
              <div>
                <strong>{i.name}</strong>
                <span>
                  收盘 <b>{i.close}</b> 点
                </span>
              </div>
              <div className="closing-range" aria-hidden="true">
                <i style={{ left: position * 100 + '%' }} />
              </div>
              <div>
                <span>低 {i.low}</span>
                <span>高 {i.high}</span>
              </div>
            </li>
          )
        })}
      </ul>
      <p>圆点表示收盘在各自当日高低区间的位置。高低相同则居中。各条刻度独立。</p>
    </>
  )
}
function ClosingCounts({ m }: { m: Counts }) {
  const rows = [
    ['上涨', m.up, 'up'],
    ['平盘', m.flat, 'flat'],
    ['下跌', m.down, 'down'],
  ] as const
  return (
    <>
      <div className="closing-stat">
        上涨占比 <b>{((m.up * 100) / m.total).toFixed(2)}%</b>
      </div>
      <div className="closing-distribution" aria-hidden="true">
        {rows.map(([k, n, t]) => (
          <i key={k} style={{ flex: n }} data-trend={t} />
        ))}
      </div>
      <dl>
        {rows.map(([k, n, t]) => (
          <div key={k}>
            <dt>
              <i data-trend={t} />
              {k}
            </dt>
            <dd>{n}</dd>
          </div>
        ))}
        <div>
          <dt>涨停</dt>
          <dd>{m.limitUp}</dd>
        </div>
        <div>
          <dt>来源总数</dt>
          <dd>{m.total}</dd>
        </div>
        <div>
          <dt>跌停</dt>
          <dd>{m.limitDown}</dd>
        </div>
      </dl>
      <p>
        按来源标注的 A
        股股票数计算。上涨、平盘、下跌合计已核对。涨跌停不重复累加，不能从这里推断停牌家数。
      </p>
    </>
  )
}

export default function ClosingSheet({ now, cooldown, retryAt, series, close }: Props) {
  const [pending, wait] = useState<ClosingKind>()
  const [reports, save] = useState<ClosingMarket[]>([])
  const [error, warn] = useState('')
  const active = useRef(false)
  useEffect(
    () => () => {
      if (active.current) {
        active.current = false
        void window.guanchao.cancelQuote().catch(() => {})
      }
    },
    [],
  )
  async function get(kind: ClosingKind) {
    if (active.current || cooldown) return
    active.current = true
    wait(kind)
    warn('')
    const reply: ClosingReply = await window.guanchao
      .marketClose(kind)
      .catch(() => ({ ok: false as const, issue: 'network' as const }))
    if (!active.current) return
    active.current = false
    wait(undefined)
    retryAt(reply.retryAt ?? 0)
    const old = reports.some(r => r.kind === kind)
    const fail = (s: string) => warn(labels[kind] + ' · ' + s + (old ? ' 保留上次结果。' : ''))
    if (!reply.ok)
      return fail(connectionMessage(reply, errors[reply.issue] ?? '查询未成功，请稍后手动重试。'))
    const m = reply.market
    if (m.kind !== kind || m.source !== 'ashareapi/market-overview') return fail('返回类型不符。')
    const issue = updateIssue(reports, m)
    if (issue) return fail(issue)
    save(
      [...reports.filter(r => r.kind !== kind), m].sort((a, b) =>
        a.kind === b.kind ? 0 : a.kind === 'trade' ? -1 : 1,
      ),
    )
  }
  return (
    <Sheet title="收盘概览" className="online-sheet closing-sheet" onClose={close}>
      <p>
        只供个人查看。每次向 A股数据 API 查询一类市场汇总，不传股票代码。涨跌家数按来源的 T−1
        口径，可能再有延迟。
      </p>
      <div className="closing-tools">
        {(['trade', 'updown'] as const).map(k => (
          <button
            key={k}
            type="button"
            className="button"
            data-first={k === 'trade' ? '' : undefined}
            onClick={() => void get(k)}
            disabled={!!pending || cooldown > 0}
          >
            {pending === k
              ? '正在查询…'
              : (reports.some(m => m.kind === k) ? '刷新' : '查询') + labels[k]}
          </button>
        ))}
        <button
          type="button"
          className="link"
          disabled={!!pending || (!reports.length && !error)}
          onClick={() => {
            save([])
            warn('')
          }}
        >
          清除概览
        </button>
      </div>
      {cooldown > 0 && <p role="status">与其他行情查询共用冷却，{cooldown} 秒后可再试。</p>}
      {error && <p role="alert">{error}</p>}
      {reports.length === 2 && (
        <p className="closing-banner" role="status">
          {reports[0].sessionDate === reports[1].sessionDate
            ? '两份数据日期相同。未核实同一成交时点。'
            : '两份数据日期不同，请分开查看。'}
        </p>
      )}
      {reports.length > 0 ? (
        <div className="closing-cards">
          {reports.map(m => (
            <section key={m.kind} className="closing-card" aria-label={labels[m.kind]}>
              <h3>{labels[m.kind]}</h3>
              <Receipt m={m} now={now} />
              {m.kind === 'trade' ? (
                <>
                  <ClosingPoints m={m} />
                  <Compare m={m} series={series} now={now} />
                </>
              ) : (
                <ClosingCounts m={m} />
              )}
            </section>
          ))}
        </div>
      ) : (
        <div className="closing-start">
          <h3>先选一类汇总</h3>
          <p>查看上证指数、深证成指和创业板指的高低收及两市成交额，或单独查看带数据日期的涨跌家数。</p>
          <p>如需在本机核对历史点位，请先去「指数对照」查询上证指数或创业板指。</p>
        </div>
      )}
      <p>
        「市场涨跌」另用缺少交易日期的分布，不能用本页补定它的日期。关闭本页即清除汇总，不自动刷新，不写入研究、提醒或账户。
      </p>
    </Sheet>
  )
}
