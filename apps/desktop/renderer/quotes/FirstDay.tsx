import { useLayoutEffect, useRef } from 'react'
import { shanghaiStamp, type OnlineQuote } from '@stock/contracts'
import { DayChart, money } from './DayChart'
import { sessionHint } from './calendar'
import { move } from './group'
import { dayChange } from './priceChange'

export default function FirstDay({
  quote,
  now,
  previous,
}: {
  quote: OnlineQuote
  now: number
  previous: boolean
}) {
  const area = useRef<HTMLElement>(null)
  const { symbol, bars, receivedAt, evidence, stale, degraded } = quote
  const bar = bars[0]
  const stamp = sessionHint(bar.date, evidence.checkedAt, now)
  const delta = move(quote)
  useLayoutEffect(() => {
    // Do not take the focus away from the editor or scroll over another panel.
    const form = area.current?.closest('.first-quote')
    if (form?.contains(document.activeElement)) {
      form.scrollIntoView({ block: 'start' })
    }
  }, [])
  return (
    <section ref={area} className="fq-result" aria-label={symbol + ' 首页报价'}>
      <header role="status" aria-atomic="true">
        <div>
          <b>{symbol}</b>
          <span>
            {previous ? '上次结果' : stamp.isToday ? '今日返回价' : '该日返回价'} ·{' '}
            <time>{bar.date}</time>
          </span>
        </div>
        <div>
          <strong>{money(bar.last)} 元</strong>
          <span className={delta === null || !delta ? '' : delta > 0 ? 'up' : 'down'}>
            {delta === null ? '前价待核' : '较前一开市日 ' + dayChange(bar.last, bars[1].last)}
          </span>
        </div>
      </header>
      <p>北京 · 本机接收 {shanghaiStamp(receivedAt)} · 成交时刻待核</p>
      {(stale || degraded || now < evidence.checkedAt || now - receivedAt >= 300_000) && (
        <p className="fq-flags">
          {stale && <b>源端旧缓存</b>}
          {degraded && <b>行情源已降级</b>}
          {now < evidence.checkedAt ? (
            <b>本机时钟待核</b>
          ) : (
            now - receivedAt >= 300_000 && <b>接收已满 5 分钟，需手动刷新</b>
          )}
        </p>
      )}
      {stamp.notice && <p>{stamp.notice}</p>}
      <DayChart bars={bars} />
      <p>
        {bars.length} 条原价日线 ·{' '}
        {evidence.identity === 'market-and-code'
          ? '已核市场和代码'
          : evidence.identity === 'code-only'
            ? '仅回显代码'
            : '按请求关联，未回显代码'}
        。最新一日可能还没收盘。涨跌按相邻开市日原价估算，交易所昨收和个股状态未核实。
      </p>
      <p>左右键查看各日。修改代码、切换页面或打开面板时清空，不自动收藏。</p>
    </section>
  )
}
