import { useEffect, useRef, useState } from 'react'
import { ArrowRight, ChartCandlestick, CircleAlert, RefreshCw, Search, Star, X } from 'lucide-react'
import { shanghaiStamp, type OnlineQuote, type QuoteIssue, type QuoteReply } from '@stock/contracts'
import { IconButton, Segmented, Sheet } from '@stock/ui'
import { DayChart, DayTable, count, money, rate } from './DayChart'
import { examples, loadPins, lookup, maxPins, savePins } from './symbols'
import './quotes.css'

const messages: Record<QuoteIssue, string> = {
  symbol: '请填写沪深 A 股的 6 位代码，如 600000 或 000001.SZ。暂不支持指数、基金和北交所。',
  busy: '上一笔查询还在结束，请稍后重试。',
  limit: '查询过于频繁，请稍后再试。',
  timeout: '行情源响应超时，请检查网络后重试。',
  network: '无法连接行情源，请检查网络、系统时间和代理设置。',
  cancelled: '已取消查询。',
  upstream: '已连上行情源，但这次取数失败。请核对代码，稍后手动重试。',
  unavailable: '行情服务没有返回可用数据。请稍后再试。',
  empty: '这个代码没有行情记录，请核对代码或稍后再试。',
  format: '返回的代码、日期、价格或格式未通过检查，已停止更新。',
}

function Details({ quote, now }: { quote: OnlineQuote; now: number }) {
  const [mode, setMode] = useState<'chart' | 'rows'>('chart')
  const { symbol, bars, receivedAt, stale, cacheSeconds, degraded } = quote
  const [bar, previous] = bars
  const delta = previous ? bar.last - previous.last : null
  const sign = delta !== null && delta > 0 ? '+' : ''
  const today = shanghaiStamp(now).slice(0, 10)
  return (
    <section className="online-result" aria-label={symbol + ' 查询结果'}>
      {(bar.date !== today || stale || degraded || now - receivedAt >= 300000) && (
        <div className="online-notice" role="status">
          <CircleAlert size={15} />
          <div>
            {bar.date !== today && <span>非今日行情，请留意休市、停牌或数据延迟。 </span>}
            {stale && (
              <span>
                行情源返回旧缓存。
                {cacheSeconds !== null &&
                  '缓存已存 ' + count(cacheSeconds) + ' 秒，实际行情可能更早。'}{' '}
              </span>
            )}
            {degraded && <span>行情源已降级，数据可能滞后。 </span>}
            {now - receivedAt >= 300000 && <span>接收已超过 5 分钟，请手动刷新。</span>}
          </div>
        </div>
      )}
      <div className="online-overview">
        <div className="online-price">
          <div className="online-identity">
            <strong>{examples[symbol] ?? (symbol.endsWith('.SH') ? '沪市 A 股' : '深市 A 股')}</strong>
            <span>{symbol}</span>
          </div>
          <div className={delta === null || !delta ? '' : delta > 0 ? 'up' : 'down'}>
            <strong data-testid="online-price">{money(bar.last)}</strong>
            <small> 元</small>
            {delta !== null && (
              <span className="online-delta">
                {sign}
                {money(delta)}　{sign}
                {((100 * delta) / previous.last).toFixed(2)}%
              </span>
            )}
          </div>
          <small>最新价{previous ? ' · 较 ' + previous.date + ' 记录' : ' · 无上一条记录'}</small>
        </div>
        <dl className="online-metrics">
          {[
            ['开盘', money(bar.open)],
            ['最高', money(bar.high)],
            ['最低', money(bar.low)],
            ['成交量（手）', count(bar.lots)],
            ['成交额（元）', count(bar.amount)],
            ['换手率', rate(bar.turnover)],
          ].map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="online-stamp">
        <strong>行情日 {bar.date}</strong>
        <span>本机接收 {shanghaiStamp(receivedAt)}（北京时间）</span>
        <span>未提供盘中时刻</span>
      </div>
      <div className="online-chart-head">
        <strong>最近 {bars.length} 条日线</strong>
        <span className="spacer" />
        <Segmented
          label="查看行情"
          value={mode}
          onChange={setMode}
          options={[
            ['chart', '日 K'],
            ['rows', '明细'],
          ]}
        />
      </div>
      {mode === 'chart' ? <DayChart key={receivedAt} bars={bars} /> : <DayTable bars={bars} />}
      <p className="online-note">
        {mode === 'chart' ? '移动指针或用左右键逐日查看。' : '— 表示未提供有效值。'}
        盘中末条可能未收盘，价差按相邻记录计算，除权除息时可能与交易所涨跌幅不同。
      </p>
    </section>
  )
}

export function QuoteSheet({ initial = '', close }: { initial?: string; close: () => void }) {
  const [input, setInput] = useState(initial)
  const symbol = lookup(input)
  const [pins, setPins] = useState(loadPins)
  const [pinError, setPinError] = useState('')
  const [replies, setReplies] = useState<OnlineQuote[]>([])
  const quote = replies.find(q => q.symbol === symbol)
  const [waiting, setWaiting] = useState(false)
  const [error, setError] = useState('')
  const [retryAt, setRetryAt] = useState(0)
  const [now, setNow] = useState(Date.now)
  const active = useRef(false)
  const codeField = useRef<HTMLInputElement>(null)
  const retry = Boolean(error && symbol && !quote)
  const action = quote ? '刷新行情' : retry ? '重新查询' : '查询行情'
  const cooldown = Math.max(0, Math.ceil((retryAt - now) / 1000))
  useEffect(() => {
    if (!cooldown && !quote) return
    const id = window.setInterval(() => setNow(Date.now()), cooldown ? 1000 : 15000)
    return () => window.clearInterval(id)
  }, [!!cooldown, !!quote])
  useEffect(
    () => () => {
      if (active.current) {
        active.current = false
        void window.guanchao.cancelQuote().catch(() => {})
      }
    },
    [],
  )
  function choose(code: string) {
    setInput(code)
    setError('')
    setPinError('')
    setNow(Date.now())
  }
  function pin(code: string) {
    const next = pins.includes(code) ? pins.filter(item => item !== code) : [...pins, code]
    if (next.length > maxPins) return setPinError('最多收藏 ' + maxPins + ' 只，请先移除一只。')
    if (!savePins(next)) return setPinError('无法在本机保存代码，请检查磁盘空间。')
    setPins(next)
    setPinError('')
  }
  async function query() {
    if (active.current || cooldown) return
    if (!symbol) {
      setError(messages.symbol)
      codeField.current?.focus()
      return
    }
    active.current = true
    setWaiting(true)
    setError('')
    setInput(symbol)
    const result: QuoteReply = await window.guanchao
      .onlineQuote(symbol)
      .catch(() => ({ ok: false as const, issue: 'network' as const }))
    if (!active.current) return
    active.current = false
    setWaiting(false)
    setNow(Date.now())
    setRetryAt(result.retryAt ?? 0)
    if (!result.ok) return setError(messages[result.issue])
    if (result.quote.symbol !== symbol || (quote && result.quote.bars[0].date < quote.bars[0].date))
      return setError('行情代码不符或日期早于上次记录，未更新。')
    setReplies(old => [result.quote, ...old.filter(q => q.symbol !== symbol)].slice(0, maxPins))
  }
  return (
    <Sheet
      title={quote ? '沪深真实行情 · ' + quote.symbol : '沪深真实行情'}
      className="online-sheet"
      onClose={close}
    >
      <div className="online-source">
        <span className="online-badge">延迟参考</span>
        <span>A股数据 API · ashareapi.com</span>
        <span>免费档约 5 分钟更新 · 不自动刷新</span>
      </div>
      <form
        className="online-form"
        onSubmit={e => {
          e.preventDefault()
          void query()
        }}
      >
        <div className="online-field">
          <Search size={16} />
          <input
            data-first
            ref={codeField}
            aria-label="沪深股票代码"
            placeholder="输入 6 位股票代码"
            autoComplete="off"
            spellCheck={false}
            maxLength={20}
            value={input}
            disabled={waiting}
            onChange={e => choose(e.target.value)}
          />
          {input && (
            <IconButton
              label="清空股票代码"
              disabled={waiting}
              onClick={() => {
                choose('')
                codeField.current?.focus()
              }}
            >
              <X size={14} />
            </IconButton>
          )}
        </div>
        <button type="submit" className="button primary" disabled={waiting || cooldown > 0}>
          {quote || retry ? <RefreshCw size={14} /> : <ArrowRight size={15} />}
          {waiting ? '查询中…' : cooldown ? cooldown + ' 秒后重试' : action}
        </button>
        {symbol && (
          <IconButton
            label={pins.includes(symbol) ? '移除收藏' : '收藏代码'}
            className="online-star"
            aria-pressed={pins.includes(symbol)}
            onClick={() => pin(symbol)}
          >
            <Star size={18} fill={pins.includes(symbol) ? 'var(--moon)' : 'none'} />
          </IconButton>
        )}
      </form>
      <p className="online-note">
        仅在查询或刷新时，桌面会直连行情源并发送当前代码。限个人非商业研究，收藏只在本机保存代码。
      </p>
      {pins.length > 0 && (
        <div className="online-picks">
          <span>收藏</span>
          {pins.map(code => (
            <button
              key={code}
              disabled={waiting}
              aria-pressed={symbol === code}
              onClick={() => choose(code)}
            >
              {examples[code] ?? code}
            </button>
          ))}
        </div>
      )}
      {pinError && <p role="alert">{pinError}</p>}
      {error && (
        <div className="online-notice" role="alert">
          <CircleAlert size={15} />
          <div>
            {error}
            {quote && ' 下方保留上次查询结果。'}
          </div>
        </div>
      )}
      {waiting && (
        <div className="online-notice" role="status">
          正在查询 {symbol} {quote && '· 下方为上次结果'}
          <button
            type="button"
            className="link"
            onClick={() => void window.guanchao.cancelQuote().catch(() => {})}
          >
            取消查询
          </button>
        </div>
      )}
      {quote ? (
        <Details key={quote.symbol} quote={quote} now={now} />
      ) : (
        <div className="online-start">
          <ChartCandlestick size={29} strokeWidth={1.4} />
          <h3>输入代码，查看价格与日 K</h3>
          <p>也可以选择下方示例，再点「查询行情」。</p>
          <div className="online-examples">
            {Object.entries(examples).map(([code, name]) => (
              <button
                key={code}
                disabled={waiting}
                aria-pressed={symbol === code}
                onClick={() => choose(code)}
              >
                <strong>{name}</strong>
                <span>{code}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {replies.length > (quote ? 1 : 0) && (
        <div className="online-picks online-recent">
          <span>本次查看</span>
          {replies.map(q => (
            <button
              key={q.symbol}
              aria-pressed={q.symbol === symbol}
              disabled={waiting}
              onClick={() => choose(q.symbol)}
            >
              {q.symbol} · {money(q.bars[0].last)}
              <small>
                {q.bars[0].date}
                {q.stale || q.degraded ? ' · 滞后' : ''}
              </small>
            </button>
          ))}
        </div>
      )}
      <p className="online-note online-end">
        关闭后清除面板中的报价。行情不写入演示、研究、模型或模拟账户。每分钟最多 5 次，请核对后使用。
      </p>
    </Sheet>
  )
}
