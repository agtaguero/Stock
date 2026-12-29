import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { ArrowUpRight, Search, Star } from 'lucide-react'
import { IconButton, Sheet } from '@stock/ui'
import { change, FinancialChart, percent, price, Sparkline } from '@stock/charts'
import type { Indicator } from '@stock/charts'
import type { Bar, Quote } from '@stock/contracts'
import { advance, belongsToLoad, frameSummary, subset, toggle } from './tape'
import type { Tape } from './tape'
import './load.css'

interface LoadProps {
  quotes: Quote[]
  history: Record<string, Bar[]>
  onClose: () => void
  stress: () => Promise<Record<string, unknown>>
}

const count = (n: number) => n.toLocaleString('zh-CN')
const noop = () => {}
const overlays: Indicator[] = ['volume']
const color = (q: Quote) => (q.price > q.prevClose ? 'up' : q.price < q.prevClose ? 'down' : '')

// Keep frame sampling isolated from the virtual list and the chart. This is an
// observation of the visible window only, never a score or a fabricated pass.
function FrameTimes() {
  const [metrics, set] = useState<ReturnType<typeof frameSummary>>(null)
  useEffect(() => {
    const samples: number[] = []
    let previous = 0,
      updated = 0,
      frame = 0
    const tick = (now: number) => {
      if (!document.hidden) {
        if (previous && now > previous) {
          samples.push(now - previous)
          if (samples.length > 600) samples.shift()
        }
        previous = now
        if (now - updated > 1000) {
          updated = now
          set(frameSummary(samples))
        }
      } else previous = 0
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [])
  return (
    <span className="load-metrics" id="load-frames" title="可见窗口最近 600 个动画帧间隔，含空闲时段">
      {metrics && metrics.n >= 20
        ? '最近 ' +
          metrics.n +
          ' 帧 · P95 ' +
          metrics.p95.toFixed(1) +
          ' ms · 超 50 ms ' +
          metrics.over50 +
          ' 帧'
        : '正在采集帧间隔…'}
    </span>
  )
}

function Worker({ stress, quotes, bars }: Pick<LoadProps, 'stress'> & { quotes: number; bars: number }) {
  const [phase, mark] = useState<'idle' | 'running' | 'done' | 'error'>('idle')
  const [report, write] = useState('')
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  async function run() {
    if (phase === 'running') return
    const start = performance.now()
    mark('running')
    write('后台计算中，可继续滚动和切股。')
    try {
      const result = await stress()
      if (!alive.current) return
      if (!belongsToLoad(result, quotes, bars)) {
        write('后台回执与本次样本数量不符。请重新打开负载检查。')
        mark('error')
        return
      }
      write(
        '已核对 ' +
          count(quotes) +
          ' 条报价和 ' +
          count(bars) +
          ' 根历史 · 计算与往返 ' +
          Math.round(performance.now() - start) +
          ' ms',
      )
      mark('done')
    } catch {
      if (!alive.current) return
      write('未收到计算结果。临时自选仍在，请重试或查看后台连接。')
      mark('error')
    }
  }
  return (
    <>
      <span id="load-result" role="status" className={phase === 'error' ? 'warning' : 'muted'}>
        {report || '运行计算时，可以同时检索、切股和增删自选。'}
      </span>
      <span className="spacer" />
      <button
        type="button"
        id="load-stress"
        data-phase={phase}
        className="button primary"
        aria-busy={phase === 'running'}
        aria-disabled={phase === 'running'}
        onClick={() => void run()}
      >
        {phase === 'running'
          ? '正在计算…'
          : phase === 'done'
            ? '再次计算'
            : phase === 'error'
              ? '重试计算'
              : '运行压力计算'}
      </button>
    </>
  )
}

const LoadChart = memo(function LoadChart({ quote, bars }: { quote: Quote; bars: Bar[] }) {
  const [table, show] = useState(false)
  const data = useMemo(() => [{ quote, bars, events: [] }], [quote, bars])
  const last = bars.at(-1)!
  return (
    <>
      <FinancialChart
        data={data}
        at={last.time.slice(-8)}
        date={last.time.slice(0, 10)}
        period="day"
        initialCandles="all"
        indicators={overlays}
        tracks={[]}
        theme={document.documentElement.dataset.theme ?? 'light'}
        replay={false}
        onClock={noop}
        onSeek={noop}
        onEvent={noop}
        onScale={noop}
        onTrackList={noop}
        onTable={() => show(true)}
      />
      {table && (
        <Sheet title={quote.symbol + ' · 合成日 K'} onClose={() => show(false)} className="table-sheet">
          <table className="bars-table">
            <thead>
              <tr>
                {['日期', '开', '高', '低', '收', '量（股）'].map(k => (
                  <th key={k}>{k}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bars
                .slice()
                .reverse()
                .map(b => (
                  <tr key={b.time}>
                    <th scope="row">{b.time.slice(0, 10)}</th>
                    <td>{price(b.open)}</td>
                    <td>{price(b.high)}</td>
                    <td>{price(b.low)}</td>
                    <td>{price(b.close)}</td>
                    <td>{count(b.volume)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </Sheet>
      )}
    </>
  )
})

function useTape(initial: Quote[]) {
  const [tape, setTape] = useState<Tape>(() => ({ quotes: initial, sequence: 0 }))
  const [playing, play] = useState(false)
  const [error, fail] = useState(false)
  useEffect(() => {
    if (!playing) return
    let active = true
    let cursor = tape
    let timer: number
    async function next() {
      const start = performance.now()
      try {
        const response = await window.guanchao.loadTick(cursor.sequence + 1)
        if (!active) return
        cursor = advance(cursor, response)
        setTape(cursor)
        if (cursor.sequence === 600) play(false)
        else timer = window.setTimeout(next, Math.max(100, 1000 - (performance.now() - start)))
      } catch {
        if (active) {
          play(false)
          fail(true)
        }
      }
    }
    timer = window.setTimeout(next, 1000)
    // Only a new Play action creates a loop. Late answers after pause,
    // restart or close never replace the last verified row set.
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [playing])
  function togglePlayback() {
    fail(false)
    if (tape.sequence === 600) setTape({ quotes: initial, sequence: 0 })
    play(!playing)
  }
  return { ...tape, playing, error, togglePlayback }
}

export function LoadCheck({ quotes: initial, history, onClose, stress }: LoadProps) {
  const { quotes, sequence, playing, error, togglePlayback } = useTape(initial)
  const [watch, setWatch] = useState(() => new Set(quotes.slice(0, 300).map(q => q.symbol)))
  const [onlyWatch, mode] = useState(false)
  const [query, search] = useState('')
  const [symbol, select] = useState(quotes[0]?.symbol)
  const rows = useMemo(() => subset(quotes, watch, onlyWatch, query), [quotes, watch, onlyWatch, query])
  const total = useMemo(
    () => Object.values(history).reduce((sum, bars) => sum + bars.length, 0),
    [history],
  )
  const idx = Math.max(
    0,
    rows.findIndex(q => q.symbol === symbol),
  )
  const current = rows[idx]
  const bars = current && history[current.symbol]
  const list = useRef<HTMLDivElement>(null)
  const elapsed = useRef<HTMLSpanElement>(null)
  const started = useRef(0)
  const composing = useRef(false)
  const rowHeight = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) > 15 ? 56 : 46
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => list.current,
    estimateSize: () => rowHeight,
    overscan: 7,
    getItemKey: i => rows[i]!.symbol,
  })
  useLayoutEffect(() => {
    if (current) virtual.scrollToIndex(idx, { align: 'auto' })
    else if (list.current) list.current.scrollTop = 0
  }, [query, onlyWatch, current?.symbol, idx, virtual])
  useLayoutEffect(() => {
    if (!started.current) return
    const time = started.current
    const handle = requestAnimationFrame(() => {
      if (elapsed.current)
        elapsed.current.textContent = '检索至下一帧 ' + Math.round(performance.now() - time) + ' ms'
    })
    return () => cancelAnimationFrame(handle)
  }, [query])
  function choose(index: number, focus = false) {
    const target = Math.max(0, Math.min(rows.length - 1, index))
    const q = rows[target]
    if (!q) return
    select(q.symbol)
    virtual.scrollToIndex(target, { align: 'auto' })
    if (focus)
      requestAnimationFrame(() =>
        document.getElementById('load-row-' + q.symbol)?.focus({ preventScroll: true }),
      )
  }
  function toggleAt(q: Quote, index: number) {
    if (onlyWatch && watch.has(q.symbol)) {
      const next = rows[index + 1] ?? rows[index - 1]
      if (current?.symbol === q.symbol && next) select(next.symbol)
      requestAnimationFrame(() => {
        const focus = next && document.getElementById('load-star-' + next.symbol)
        const target = focus ?? document.getElementById('load-query')
        target?.focus({ preventScroll: true })
      })
    }
    setWatch(prev => toggle(prev, q.symbol))
  }
  function reset() {
    mode(false)
    search('')
    select(quotes[0]?.symbol)
  }
  return (
    <Sheet
      title="行情负载检查"
      className="load-sheet"
      onClose={onClose}
      actions={
        <>
          <Worker stress={stress} quotes={quotes.length} bars={total} />
          <button className="button" onClick={onClose}>
            完成
          </button>
        </>
      }
    >
      <div className="load-caption">
        <span>
          完全合成 · {count(quotes.length)} 条报价和 {count(total)} 根日 K
        </span>
        <span>临时自选随窗口关闭清除。压力计算固定在 14:32:08。</span>
        <div className="load-playback">
          <span id="load-time" data-sequence={sequence}>
            {quotes[0]?.time}
          </span>
          <button className="button" id="load-play" aria-pressed={playing} onClick={togglePlayback}>
            {playing
              ? '暂停刷新'
              : error
                ? '重试刷新'
                : sequence === 600
                  ? '从头播放'
                  : sequence
                    ? '继续刷新'
                    : '每秒刷新'}
          </button>
        </div>
        {error && (
          <span role="alert" className="warning">
            未确认下一秒的报价，保留上次读数。
          </span>
        )}
      </div>
      <div className="load-board" data-short={rows.length < 2}>
        <section className="load-sidebar">
          <div className="load-search">
            <Search size={15} />
            <input
              data-first
              id="load-query"
              type="search"
              aria-label="搜索合成报价"
              maxLength={60}
              placeholder="查名称或 TEST 代码"
              value={query}
              onCompositionStart={() => {
                composing.current = true
              }}
              onCompositionEnd={() => {
                composing.current = false
              }}
              onChange={e => {
                started.current = performance.now()
                search(e.target.value)
              }}
              onKeyDown={e => {
                if (e.nativeEvent.isComposing || composing.current) return
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter') {
                  e.preventDefault()
                  choose(
                    idx + (e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0),
                    e.key === 'Enter',
                  )
                }
              }}
            />
          </div>
          <div className="load-filters">
            <button
              id="load-all"
              className={'button' + (!onlyWatch ? ' raised' : '')}
              aria-pressed={!onlyWatch}
              onClick={() => mode(false)}
            >
              全部 {count(quotes.length)}
            </button>
            <button
              id="load-watch"
              className={'button' + (onlyWatch ? ' raised' : '')}
              aria-pressed={onlyWatch}
              onClick={() => mode(true)}
            >
              临时自选 {count(watch.size)}
            </button>
          </div>
          <div
            className="load-scroll"
            role="list"
            ref={list}
            aria-label={'合成证券 ' + rows.length + ' 只'}
          >
            <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
              {virtual.getVirtualItems().map(row => {
                const q = rows[row.index]!
                const active = current?.symbol === q.symbol
                const selected = watch.has(q.symbol)
                return (
                  <div
                    role="listitem"
                    className={'load-row' + (active ? ' chosen' : '')}
                    key={q.symbol}
                    aria-setsize={rows.length}
                    aria-posinset={row.index + 1}
                    style={{ top: row.start, height: rowHeight }}
                  >
                    <button
                      className="load-stock"
                      id={'load-row-' + q.symbol}
                      data-time={q.time}
                      aria-pressed={active}
                      tabIndex={active ? 0 : -1}
                      onClick={() => choose(row.index)}
                      onKeyDown={e => {
                        const delta = {
                          ArrowUp: -1,
                          ArrowDown: 1,
                          Home: -rows.length,
                          End: rows.length,
                        }[e.key]
                        if (!delta) return
                        e.preventDefault()
                        choose(row.index + delta, true)
                      }}
                    >
                      <span>
                        <strong className="truncate">{q.name}</strong>
                        <small>{q.symbol}</small>
                      </span>
                      <Sparkline quote={q} at={q.time} />
                      <span>
                        {price(q.price)}
                        <small className={color(q)}>{percent(change(q.price, q.prevClose))}</small>
                      </span>
                    </button>
                    <IconButton
                      id={'load-star-' + q.symbol}
                      label={(selected ? '移出临时自选 ' : '加入临时自选 ') + q.symbol}
                      aria-pressed={selected}
                      onClick={() => toggleAt(q, row.index)}
                    >
                      <Star size={15} fill={selected ? 'currentColor' : 'none'} />
                    </IconButton>
                  </div>
                )
              })}
            </div>
            {!rows.length && (
              <div className="load-none">
                <span>没有匹配的合成证券</span>
                <button className="link" onClick={reset}>
                  重置搜索
                </button>
              </div>
            )}
          </div>
        </section>
        <section
          id="load-current"
          data-symbol={current?.symbol ?? ''}
          data-time={current?.time}
          className="load-main"
        >
          {current ? (
            <>
              <div className="load-title">
                <h2>{current.name}</h2>
                <span>{current.symbol}</span>
                <span className="spacer" />
                <b>{price(current.price)}</b>
                <strong className={color(current)}>
                  {percent(change(current.price, current.prevClose))}
                </strong>
              </div>
              <div className="load-subtitle muted">
                <span>
                  合成报价 {current.time} · 昨收 {price(current.prevClose)}
                </span>
                {!!bars?.length && (
                  <span>
                    {bars.length} 根日 K · 截至 {bars.at(-1)!.time.slice(0, 10)} 收盘
                  </span>
                )}
              </div>
              {bars?.length ? (
                <LoadChart quote={current} bars={bars} />
              ) : (
                <div className="load-none">
                  <strong>这只证券只提供合成报价</strong>
                  <span>历史数据覆盖前 {count(Object.keys(history).length)} 只证券。</span>
                  <button className="link" onClick={reset}>
                    查看第一只 <ArrowUpRight size={14} />
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="load-none">选择一条合成报价查看</div>
          )}
        </section>
      </div>
      <div className="load-diagnostics">
        <span>当前结果 {count(rows.length)} 只</span>
        <span ref={elapsed} />
        <span className="spacer" />
        <FrameTimes />
      </div>
    </Sheet>
  )
}
