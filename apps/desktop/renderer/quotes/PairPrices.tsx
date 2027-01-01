import { useEffect, useRef, useState } from 'react'
import {
  shanghaiStamp,
  homeFailureCategory,
  type LongHistory,
  type PairQuery,
  type AdjustedHistory,
  type AdjustedReply,
} from '@stock/contracts'
import { connectionMessage } from './connection'
import { pairedBasis } from './pairedBasis'
import './paired-basis.css'

export interface PairAccess {
  now: number
  disabled: boolean
  load: (q: PairQuery) => Promise<AdjustedReply | undefined>
}

const outcomes = { equal: '相同', half: '半分内', one: '半分至一分', larger: '超过一分' }
const keys = { open: '开盘', high: '最高', low: '最低', last: '收盘' }
type Result = { ticket: AdjustedHistory; report: ReturnType<typeof pairedBasis> }

function Readout({ result }: { result: Result }) {
  const {
    ticket: q,
    report: { counts, dates },
  } = result
  const [day, choose] = useState(1)
  const row = dates[day]
  return (
    <section className="paired-prices" aria-label="两家前复权对照">
      <div className="paired-counts" role="status">
        <span>两日八项</span>
        <strong data-equal={counts.equal}>相同 {counts.equal}</strong>
        <span>有差且在半分内 {counts.half}</span>
        <span>超过半分至一分 {counts.one}</span>
        <strong data-larger={counts.larger}>超过一分 {counts.larger}</strong>
      </div>
      <p>
        把比例前复权四舍五入到分后，{counts.rounded} 项相同。另有 {counts.raw} 项与原价相同，可能重合。
      </p>
      <div className="paired-switch" role="group" aria-label="选择逐项核对日">
        {[1, 0].map(n => (
          <button
            type="button"
            className="button"
            key={dates[n].date}
            aria-pressed={day === n}
            onClick={() => choose(n)}
          >
            {dates[n].date}
          </button>
        ))}
      </div>
      <p>差额为 A股数据减 TickFlow 比例前复权，单位元。按原数判断，≈ 表示显示值有舍入。</p>
      <div className="paired-list">
        {row.items.map(item => (
          <article key={item.field}>
            <h5>
              {keys[item.field]} <span data-band={item.band}>{outcomes[item.band]}</span>
            </h5>
            <dl>
              <div>
                <dt>A股数据</dt>
                <dd>{String(item.other)}</dd>
              </div>
              <div>
                <dt>TickFlow</dt>
                <dd>{String(item.ratio)}</dd>
              </div>
              <div>
                <dt>差额</dt>
                <dd>{item.difference}</dd>
              </div>
            </dl>
          </article>
        ))}
      </div>
      <p>
        {q.identity === 'request-only'
          ? '按请求关联，未回显代码'
          : q.identity === 'code-only'
            ? '仅回显代码'
            : '已回显市场和代码'}{' '}
        · A股数据接收 {shanghaiStamp(q.receivedAt)}（北京）
      </p>
      {(q.stale || q.degraded) && (
        <p className="daily-alert">
          {q.stale ? 'A股数据返回旧缓存。' : ''}
          {q.degraded ? 'A股数据服务已降级。' : ''}
        </p>
      )}
      <details>
        <summary>两种前复权能混在一起吗？</summary>
        <p>
          不建议拼接。A股数据按接口说明标前复权，TickFlow
          请求比例前复权。两次请求的口径、调整基准日和精度可能不同。差额不能确定算法、交易所昨收或哪一方正确。
        </p>
        <p>
          A股数据 · 请求 {shanghaiStamp(q.requestedAt)} · 校验 {shanghaiStamp(q.checkedAt)}
          （北京）。TickFlow 的两次接收时间见「请求与回执」。
        </p>
        <p>半分为 0.005 元，恰好半分计入半分内。恰好一分计入超过半分至一分。取整到分时半分向上。</p>
      </details>
    </section>
  )
}

type Props = { query: PairQuery; raw: LongHistory; adjusted: LongHistory; access: PairAccess }
export default function PairPrices({ query, raw, adjusted, access }: Props) {
  const [result, save] = useState<Result>()
  const [error, showError] = useState<{ message: string; category: string }>()
  const fail = (message: string, category = 'page-check') =>
    showError({ message, category: homeFailureCategory(category) })
  const [busy, wait] = useState(false)
  const active = useRef(false)
  useEffect(
    () => () => {
      active.current = false
    },
    [],
  )
  async function request() {
    if (access.disabled || active.current) return
    active.current = true
    wait(true)
    showError(undefined)
    const reply = await access.load(query)
    if (!active.current) return
    active.current = false
    wait(false)
    if (!reply) return
    if (!reply.ok) {
      const message =
        reply.issue === 'empty'
          ? '没有返回所选日线。'
          : reply.issue === 'format'
            ? '未取得日期和口径均相符的两条记录。'
            : reply.issue === 'limit'
              ? '请求受限，请稍后手动重试。'
              : reply.issue === 'clock'
                ? '请先核对本机时间。'
                : reply.issue === 'cancelled'
                  ? '已取消查询。'
                  : '未完成查询。'
      return fail(connectionMessage(reply, message), reply.connection?.reason ?? reply.issue)
    }
    const ticket = reply.history
    if (
      result &&
      (ticket.requestedAt < result.ticket.checkedAt ||
        (!result.ticket.stale && !result.ticket.degraded && (ticket.stale || ticket.degraded)))
    )
      return fail('接收时间倒退或服务质量下降，未更新。')
    try {
      save({ ticket, report: pairedBasis(query, raw, adjusted, ticket) })
    } catch {
      fail('代码、日期或时钟不符，无法逐项核对。')
    }
  }
  const blocked = result && access.now < result.ticket.checkedAt
  return (
    <details className="paired-box">
      <summary>对照另一家的前复权</summary>
      <p>
        另点查询才把 {query.symbol} 和 {query.start} 至 {query.end} 发给 A股数据
        API（api.ashareapi.com）。仅供个人查看，不会发送上面的派现金额。换到另一对日期或切换图表后清除本次对照。
      </p>
      <button
        type="button"
        className="button"
        disabled={access.disabled || busy || !!blocked}
        onClick={() => void request()}
      >
        {busy ? '查询中…' : (result ? '刷新' : '查询') + '这两天的前复权'}
      </button>
      {busy && (
        <button
          type="button"
          className="link"
          onClick={() => void window.guanchao.cancelQuote().catch(() => {})}
        >
          取消这两天的查询
        </button>
      )}
      {error && (
        <p role="alert" data-quote-issue={error.category}>
          {error.message}
          {result && !blocked ? ' 保留上次对照。' : ''}
        </p>
      )}
      {blocked ? (
        <p role="alert" data-quote-issue="clock">
          本机时间早于本次校验，暂停显示对照。
        </p>
      ) : (
        result && <Readout result={result} />
      )}
    </details>
  )
}
