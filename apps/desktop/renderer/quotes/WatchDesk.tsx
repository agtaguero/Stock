import { useLayoutEffect, useMemo, useRef } from 'react'
import { ChevronLeft, ChevronRight, RefreshCw, X } from 'lucide-react'
import { shanghaiStamp, type OnlineQuote } from '@stock/contracts'
import { pages } from './watchDesk'
import { useDeskQuery } from './useDeskQuery'
import { sessionHint } from './calendar'
import SessionDays from './SessionDays'
import WatchDays from './WatchDays'
import RefreshReview from './RefreshReview'
import { lagSessions } from './sessionPlan'
import { move } from './group'
import { dayChange } from './priceChange'
import { money, DayChart } from './DayChart'
import { examples } from './symbols'
import { HomeSnapshot } from './HomeSnapshot'
import './watch-desk.css'

function PinRow({
  code,
  quote,
  now,
  selected,
  choose,
}: {
  code: string
  quote?: OnlineQuote | null
  now: number
  selected: boolean
  choose: () => void
}) {
  const bar = quote?.bars[0]
  const delta = quote ? move(quote) : null
  const short = examples[code]
  const name = 'pin-' + code
  const stamp = quote && bar ? sessionHint(bar.date, quote.evidence.checkedAt, now) : null
  const today = shanghaiStamp(now).slice(0, 10)
  const gap = useMemo(() => (bar ? lagSessions(bar.date, today) : null), [bar?.date, today])
  return (
    <li>
      <button
        type="button"
        aria-pressed={selected}
        aria-expanded={selected}
        aria-describedby={name + '-symbol ' + name + '-date ' + name + '-price'}
        disabled={!quote}
        onClick={choose}
        aria-label={code + (quote ? ' 查看日线' : quote === null ? ' 未返回' : ' 尚未查询')}
      >
        <span className="wd-code" id={name + '-symbol'}>
          <b>{short ?? code}</b>
          {short && <small>{code}</small>}
        </span>
        <span className="wd-date" id={name + '-date'}>
          {bar && stamp && quote ? (
            <>
              <time>{bar.date}</time>
              <small>
                {now < quote.evidence.checkedAt ? '时钟待核' : stamp.isToday ? '当日记录' : '非今日行情'}
              </small>
              {now >= quote.evidence.checkedAt && !stamp.isToday && (
                <small className={gap ? 'wd-older' : ''}>
                  {gap === null
                    ? '日历待核'
                    : gap === 0
                      ? '上一开市日'
                      : '较上一开市日早 ' + gap + ' 个开市日'}
                </small>
              )}
            </>
          ) : quote === null ? (
            '未返回'
          ) : (
            '尚未查询'
          )}
        </span>
        <span className="wd-price" id={name + '-price'}>
          <b>{bar ? money(bar.last) + ' 元' : '—'}</b>
          {quote && bar && (
            <small className={delta === null || !delta ? '' : delta > 0 ? 'up' : 'down'}>
              {delta === null ? '前价待核' : dayChange(bar.last, quote.bars[1].last)}
            </small>
          )}
        </span>
        <ChevronRight size={15} aria-hidden />
      </button>
    </li>
  )
}

function Readout({ quote, now }: { quote: OnlineQuote; now: number }) {
  const { symbol, bars, evidence, receivedAt } = quote
  const area = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const current = area.current
    if (current) {
      current.querySelector<HTMLElement>('[role="slider"]')?.focus({ preventScroll: true })
      current.scrollIntoView({ block: 'nearest' })
    }
  }, [symbol])
  const hint = sessionHint(bars[0].date, evidence.checkedAt, now)
  const identity =
    evidence.identity === 'market-and-code'
      ? '已核市场和代码'
      : evidence.identity === 'code-only'
        ? '仅回显代码'
        : '按请求关联，未回显代码'
  return (
    <section aria-label={symbol + ' 收藏日线'} className="wd-day" ref={area}>
      <h3>
        {symbol} · {bars.length} 条原价日线
      </h3>
      <small>
        {hint.today} · {identity}
      </small>
      {hint.notice && <p>{hint.notice}</p>}
      <DayChart key={symbol + '-' + receivedAt} bars={bars} />
      <button
        type="button"
        className="link"
        onClick={() => {
          document
            .getElementById('pin-' + symbol + '-symbol')
            ?.closest('button')
            ?.focus()
        }}
      >
        回到 {symbol}
      </button>
      <p>
        左右键查看各日。缺日不补。末条可能尚未收盘，涨跌按上一计划开市日原价估算，未核实交易所昨收和除权口径。
      </p>
    </section>
  )
}

export default function WatchDesk({ pins }: { pins: string[] }) {
  const groups = pages(pins)
  const desk = useDeskQuery(groups, 'pinned')
  const {
    checkingSnapshot,
    page,
    codes,
    switchTo,
    selected,
    pick,
    now,
    prior,
    data,
    hasResults,
    available,
    focus,
    cooldown,
    busy,
    previous,
    dates,
    request,
    clear,
  } = desk
  if (!codes) return null
  return (
    <section aria-label="收藏行情" className="watch-desk">
      <div className="wd-line">
        <h2>
          本机收藏 <small>{pins.length} 只</small>
        </h2>
        {groups.length > 1 && (
          <div className="wd-pages">
            <button
              type="button"
              className="icon"
              aria-label="上一页收藏"
              disabled={busy || page === 0}
              onClick={() => switchTo(page - 1)}
            >
              <ChevronLeft size={17} />
            </button>
            <span>
              {page + 1} / {groups.length}
            </span>
            <button
              type="button"
              className="icon"
              aria-label="下一页收藏"
              disabled={busy || page + 1 === groups.length}
              onClick={() => switchTo(page + 1)}
            >
              <ChevronRight size={17} />
            </button>
          </div>
        )}
      </div>
      <div className="wd-actions">
        <button type="button" className="button primary" disabled={busy || !!cooldown} onClick={request}>
          <RefreshCw size={15} aria-hidden />
          {busy && !checkingSnapshot
            ? '查询中…'
            : cooldown
              ? '请等 ' + cooldown + ' 秒'
              : (data ? '刷新本页 ' : '查询本页 ') + codes.length + ' 只'}
        </button>
        {(busy || hasResults) && (
          <button type="button" className="button" onClick={clear}>
            <X size={14} aria-hidden />
            {busy ? '取消并清空' : '清空报价'}
          </button>
        )}
        <span role="status" aria-atomic>
          {data
            ? (previous ? '上次结果' : '本次结果') +
              ' · 收到 ' +
              available.length +
              ' / ' +
              codes.length +
              ' 只'
            : checkingSnapshot
              ? '正在查单只快照'
              : busy
                ? '正在查询本页'
                : desk.snapshot
                  ? '尚无本页日线'
                  : '尚无报价'}
        </span>
      </div>
      <p>点击查询本页或刷新本页才向 ashareapi.com 发送本页代码。延迟行情，仅供个人查看。</p>
      {prior?.issue && (!busy || checkingSnapshot) && (
        <p role="alert" data-quote-issue={prior.category}>
          {prior.issue}
          {data ? '保留上次结果。' : '未填入价格。'}没有自动重试。
        </p>
      )}
      {data && (
        <>
          <p className="wd-receipt">本机接收 {shanghaiStamp(data.receivedAt)}（北京） · 成交时刻待核</p>
          <div className="wd-cautions">
            {dates.size > 1 && <span>行情日不同</span>}
            {available.some(q => q.stale) && <span>源端旧缓存</span>}
            {available.some(q => q.degraded) && <span>行情源已降级</span>}
            {data.checkedAt > now && <span>本机时钟待核</span>}
            {now - data.receivedAt >= 300000 && <span>接收已满 5 分钟，需手动刷新</span>}
          </div>
        </>
      )}
      <HomeSnapshot key={page} desk={desk} pinned />
      <SessionDays
        today={shanghaiStamp(now).slice(0, 10)}
        dates={data && now >= data.checkedAt ? available.map(q => q.bars[0].date) : []}
      />
      {data && (
        <WatchDays
          key={'days-' + page + '-' + prior?.revision}
          page={data}
          previous={previous}
          now={now}
        />
      )}
      {prior?.result?.refresh && (
        <RefreshReview
          key={page + '-' + prior.revision}
          view={prior.result.refresh}
          previous={previous}
          reversed={prior.result.refresh.newer.checkedAt > now}
        />
      )}
      <ul>
        {codes.map((code, i) => (
          <PinRow
            key={code}
            code={code}
            quote={data?.rows[i]?.quote}
            selected={focus?.symbol === code}
            now={now}
            choose={() => pick(selected === code ? '' : code)}
          />
        ))}
      </ul>
      {data && (
        <p>
          点一行看日线。{!prior?.result?.refresh && '手动刷新后可与上次逐日比较。'}
          涨跌与上一计划开市日的原价比较，可能与交易所口径不同。
        </p>
      )}
      {focus && <Readout quote={focus} now={now} />}
      <p>在「查看真实行情」中添加或移除收藏。只保存代码，打开其他面板或离开本页所在工作区就清空报价。</p>
    </section>
  )
}
