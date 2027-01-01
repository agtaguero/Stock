import { connectionMessage } from './connection'
import { useEffect, useRef, useState } from 'react'
import { Plus, Check, ArrowRight, RefreshCw } from 'lucide-react'
import { Sheet } from '@stock/ui'
import {
  shanghaiStamp,
  type QuoteGroup,
  type OnlineQuote,
  type QuoteIssue,
  type GroupReply,
} from '@stock/contracts'
import { sessionHint } from './calendar'
import { dayChange } from './priceChange'
import { checkSnapshot, move, selection } from './group'
import { examples } from './symbols'
import { money } from './DayChart'
import type { Directories } from './directory'
import './basket.css'
import GroupDays from './GroupDays'
import { useFreshDetails } from './useFreshDetails'

const errors: Partial<Record<QuoteIssue, string>> = {
  format: '代码、日期或价位不符，整组未更新。',
  symbol: '请提供 2 至 5 只不同的沪深 A 股。',
  cancelled: '已取消本次查询。',
  busy: '上一笔还在结束，请稍后再试。',
  clock: '本机时间异常，无法确认接收顺序。',
  empty: '整组无记录，请核对代码。',
  limit: '请求过于频繁，请稍后手动重试。',
  timeout: '合查超时，请稍后手动重试。',
}

interface Props {
  current?: string
  pins: string[]
  replies: OnlineQuote[]
  folders: Directories
  snapshot?: QuoteGroup
  update: (group: QuoteGroup) => void
  now: number
  cooldown: number
  retryAt: (value: number) => void
  pick: (code: string) => void
  close: () => void
}

function Result({
  snapshot,
  replies,
  now,
  pick,
  name,
  waiting,
  previous,
}: Pick<Props, 'replies' | 'now' | 'pick'> & {
  snapshot: QuoteGroup
  name: (s: string) => string
  waiting: boolean
  previous: boolean
}) {
  const visit = useFreshDetails()
  const { rows, receivedAt, checkedAt } = snapshot
  const available = rows.filter(r => r.quote)
  const different = new Set(available.map(r => r.quote!.bars[0].date)).size > 1
  const first = available[0].quote!
  return (
    <section aria-label="多股查询结果" className="basket-result">
      <header>
        <strong role="status">
          {previous ? '上次结果' : '查询结果'} · 收到 {available.length} / {rows.length} 只
        </strong>
        <span>本机接收 {shanghaiStamp(receivedAt)}（北京）</span>
      </header>
      {(different || first.stale || first.degraded || now < checkedAt || now - receivedAt >= 300000) && (
        <p className="basket-warning">
          {different && '各股行情日不同。'}
          {first.stale && '数据源返回旧缓存。'}
          {first.degraded && '行情源已降级。'}
          {now < checkedAt && '本机时钟待核。'}
          {now - receivedAt >= 300000 && '接收已超过 5 分钟，需手动刷新。'}
        </p>
      )}
      <ul>
        {rows.map(({ symbol, quote }) => {
          const bar = quote?.bars[0]
          const delta = quote ? move(quote) : null
          const open = quote && replies.includes(quote)
          const hint = bar && sessionHint(bar.date, checkedAt, now)
          return (
            <li key={symbol}>
              <div>
                <b>{name(symbol)}</b>
                <small>{symbol}</small>
              </div>
              {bar && quote && hint ? (
                <>
                  <div className="basket-last">
                    <b>{money(bar.last)} 元</b>
                    <small className={delta === null || !delta ? '' : delta > 0 ? 'up' : 'down'}>
                      {delta === null ? '前日待核' : dayChange(bar.last, quote.bars[1].last)}
                    </small>
                  </div>
                  <div>
                    <time>{bar.date}</time>
                    <small>
                      {hint.isToday ? '当日记录' : '非今日行情'} · {quote.bars.length} 条
                    </small>
                  </div>
                  {open ? (
                    <button
                      type="button"
                      aria-label={symbol + ' 查看日线'}
                      className="link"
                      onClick={() => pick(symbol)}
                      disabled={waiting}
                    >
                      查看日线 <ArrowRight size={14} aria-hidden />
                    </button>
                  ) : (
                    <small>已更新或移出</small>
                  )}
                </>
              ) : (
                <span className="basket-missing">未返回记录 · 未补价</span>
              )}
            </li>
          )
        })}
      </ul>
      <p>
        不复权。百分比仅比较相邻计划开市日的返回价，除权除息日可能与官方涨跌幅不同。交易时刻和停复牌状态未知。
      </p>
      <details className="gd-toggle" open={visit.open} onToggle={visit.onToggle}>
        <summary onClick={visit.onClick}>逐日对照 · 在同一天看这组股票</summary>
        {visit.open && (
          <GroupDays
            key={[visit.generation, snapshot.requestedAt, snapshot.checkedAt].join('-')}
            detached={available.some(({ quote }) => quote && !replies.includes(quote))}
            {...{ snapshot, name, previous, now }}
          />
        )}
      </details>
    </section>
  )
}

export default function QuoteBasket({
  current,
  pins,
  replies,
  folders,
  snapshot,
  update,
  now,
  cooldown,
  retryAt,
  pick,
  close,
}: Props) {
  const [text, type] = useState(snapshot?.rows.map(r => r.symbol).join(' ') ?? '')
  const [waiting, wait] = useState(false)
  const [error, warn] = useState('')
  const active = useRef(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const { codes, error: issue } = selection(text)
  const options = [
    ...new Set([
      ...codes,
      ...(current ? [current] : []),
      ...pins,
      ...replies.map(q => q.symbol),
      ...Object.keys(examples),
    ]),
  ]
  const name = (symbol: string) =>
    folders[symbol.endsWith('.SH') ? 'SH' : 'SZ']?.entries.find(e => e.symbol === symbol)?.name ??
    examples[symbol] ??
    (symbol.endsWith('.SH') ? '沪市 A 股' : '深市 A 股')
  const previous =
    snapshot?.rows.map(r => r.symbol).join(',') !== codes.join(',') || !!issue || !!error || waiting
  useEffect(
    () => () => {
      if (active.current) {
        active.current = false
        void window.guanchao.cancelQuote().catch(() => {})
      }
    },
    [],
  )
  async function get() {
    if (active.current || cooldown || codes.length < 2 || issue) return
    active.current = true
    wait(true)
    warn('')
    const value: GroupReply = await window.guanchao
      .quoteGroup(codes)
      .catch(() => ({ ok: false as const, issue: 'network' as const }))
    if (!active.current) return
    active.current = false
    wait(false)
    retryAt(value.retryAt ?? 0)
    if (!value.ok)
      return warn(
        connectionMessage(value, errors[value.issue] ?? '合查失败，请稍后手动重试。没有逐只重发。'),
      )
    const problem = checkSnapshot(value.group, codes, snapshot, replies)
    if (problem) return warn(problem)
    update(value.group)
  }
  return (
    <Sheet title="多股查询" className="basket-sheet" onClose={close}>
      <p>每次选 2 至 5 只。点击查询才会向 ashareapi.com 发送下列代码。免费档延迟参考，仅供个人查看。</p>
      <div className="basket-options" role="group" aria-label="从当前、收藏、本次查看或示例中选择">
        {options.map(code => {
          const selected = codes.includes(code)
          return (
            <button
              type="button"
              key={code}
              aria-pressed={selected}
              disabled={waiting || !!issue || (!selected && codes.length >= 5)}
              onClick={() =>
                type((selected ? codes.filter(c => c !== code) : [...codes, code]).join(' '))
              }
            >
              {selected ? <Check size={14} aria-hidden /> : <Plus size={14} aria-hidden />}
              {name(code)} <span>{code.slice(0, 6)}</span>
            </button>
          )
        })}
      </div>
      <div className="basket-entry">
        <label htmlFor="basket-symbols">沪深股票代码</label>
        <span>可粘贴，空格、逗号或换行分隔</span>
        <button
          type="button"
          className="link"
          disabled={waiting || !text}
          onClick={() => {
            type('')
            input.current?.focus()
          }}
        >
          清空选择
        </button>
      </div>
      <textarea
        id="basket-symbols"
        rows={2}
        data-first
        ref={input}
        value={text}
        spellCheck={false}
        disabled={waiting}
        onChange={e => type(e.target.value)}
        placeholder="如 600000, 000001"
        aria-invalid={!!issue}
        aria-describedby="basket-summary"
      />
      <div className="basket-submit">
        <span id="basket-summary" role="status" className={issue ? 'basket-warning' : ''}>
          {issue ||
            (codes.length
              ? (waiting ? '查询中 · ' : previous ? '待发送 · ' : '已查询 · ') + codes.join('　')
              : '请选择或输入代码')}
        </span>
        {waiting ? (
          <button
            type="button"
            className="button"
            onClick={() => void window.guanchao.cancelQuote().catch(() => {})}
          >
            取消合查
          </button>
        ) : (
          <button
            type="button"
            className="button primary"
            disabled={!!issue || codes.length < 2 || !!cooldown}
            onClick={get}
          >
            <RefreshCw size={15} aria-hidden />
            {cooldown
              ? cooldown + ' 秒后重试'
              : !issue && codes.length >= 2
                ? '一次查询 ' + codes.length + ' 只'
                : '一次查询'}
          </button>
        )}
      </div>
      {error && (
        <p role="alert">
          {error} {snapshot ? '保留上次结果。' : ''}
        </p>
      )}
      {snapshot && <Result {...{ snapshot, replies, now, pick, name, waiting, previous }} />}
      <footer>
        点击「查看日线」可用本组记录做同日对比。关闭沪深真实行情后清除报价，不用于模型、通知或模拟撮合。
      </footer>
    </Sheet>
  )
}
