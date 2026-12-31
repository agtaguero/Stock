import { ChartNoAxesCombined, RefreshCw, X } from 'lucide-react'
import { shanghaiStamp, type MarketBreadth } from '@stock/contracts'
import './breadth.css'

type Props = {
  value?: MarketBreadth
  busy: boolean
  waiting: boolean
  cooldown: number
  error: string
  query: () => void
  dismiss: () => void
}

function Counts({ value: m }: { value: MarketBreadth }) {
  const total = m.up + m.flat + m.down
  const share = (Math.round((m.up * 10000) / total) / 100).toFixed(2)
  const counts = [
    ['上涨', m.up, 'up'],
    ['平盘', m.flat, 'flat'],
    ['下跌', m.down, 'down'],
  ] as const
  return (
    <>
      <div className="breadth-head">
        <div>
          <span>上涨占比</span>
          <strong>{share}%</strong>
        </div>
        <p>
          <b>行情日期与时刻待核</b>
          <span>本机接收 {shanghaiStamp(m.receivedAt)}（北京）</span>
        </p>
      </div>
      {(m.stale || m.degraded) && (
        <p className="breadth-alert">
          {[m.stale && '旧缓存', m.degraded && '服务降级'].filter(Boolean).join(' · ')}，请谨慎核对。
        </p>
      )}
      <div className="breadth-bar" aria-hidden>
        {counts.map(([label, n, style]) => (
          <span key={label} data-trend={style} style={{ flex: n }} />
        ))}
      </div>
      <dl>
        {counts.map(([label, n, style]) => (
          <div key={label}>
            <dt>
              <i data-trend={style} aria-hidden />
              {label}
            </dt>
            <dd>{n}</dd>
          </div>
        ))}
        {(
          [
            ['涨停', m.limitUp],
            ['停牌', m.suspended],
            ['跌停', m.limitDown],
          ] as const
        ).map(([label, n]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{n}</dd>
          </div>
        ))}
      </dl>
      <p className="online-note">
        本机按上涨、平盘、下跌合计 {total}{' '}
        家计算，停牌单列。涨跌停家数不重复相加，与封板池口径不同。无法据此判断个股状态。
      </p>
      <details>
        <summary>分布依据</summary>
        <p className="online-note">
          A股数据 API · /v1/changedist ·
          仅供个人查阅。此请求不发送个股代码，与个股报价没有可核实的共同时间。
        </p>
        <p className="online-note">
          北京时间发起 {shanghaiStamp(m.requestedAt)}，本机校验 {shanghaiStamp(m.checkedAt)}。
          {m.cacheSeconds !== null && <>来源缓存标记 {m.cacheSeconds} 秒，不能换算为行情时间。</>}
        </p>
      </details>
    </>
  )
}

export function Breadth({ value, busy, waiting, cooldown, error, query, dismiss }: Props) {
  return (
    <section className="online-breadth" aria-label="市场涨跌分布">
      <header>
        <h3>
          <ChartNoAxesCombined size={16} aria-hidden />
          市场涨跌（家）
        </h3>
        <div>
          {busy ? (
            <button
              type="button"
              className="link"
              onClick={() => void window.guanchao.cancelQuote().catch(() => {})}
            >
              取消查询
            </button>
          ) : (
            <button type="button" className="link" disabled={waiting || cooldown > 0} onClick={query}>
              <RefreshCw size={14} aria-hidden />
              {cooldown ? cooldown + ' 秒后重试' : value ? '刷新分布' : '重试分布'}
            </button>
          )}
          <button
            type="button"
            className="link"
            disabled={busy}
            aria-label="清除市场涨跌"
            onClick={dismiss}
          >
            <X size={16} aria-hidden />
          </button>
        </div>
      </header>
      {busy && <p role="status">正在查询市场涨跌。{value && '下方是上次结果。'}</p>}
      {error && (
        <p className="breadth-alert" role="alert">
          {error}
          {value && ' 下方保留上次结果。'}
        </p>
      )}
      {value && <Counts value={value} />}
    </section>
  )
}
