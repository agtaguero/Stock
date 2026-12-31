import { teamLanes } from '../review/teams'
import type { Track } from '@stock/charts'
import { useRef } from 'react'
import { Bell, ChevronDown, Pause, Play, Star } from 'lucide-react'
import { change, FinancialChart, indicatorLabel, movingColors, percent, price } from '@stock/charts'
import { IconButton } from '@stock/ui'
import type { Detail } from '@stock/contracts'
import { useDesktop } from '../../stores/session'
import { sessions } from '../../stores/selection'
import './market.css'
import { ComparisonHeader, ComparisonTable, useComparisonFocus } from './Comparison'

export function money(n: number) {
  return n >= 1e8 ? (n / 1e8).toFixed(2) + ' 亿' : n >= 1e4 ? (n / 1e4).toFixed(2) + ' 万' : n.toFixed(2)
}

export const lots = (shares: number) => (shares / 100).toLocaleString('zh-CN')
export const tone = (n: number) => (n > 0 ? 'up' : n < 0 ? 'down' : '')

function getTracks(item: Detail, replay: boolean): Track[] {
  const find = (title: string) => item.events.find(e => e.title === title)
  if (item.quote.symbol === 'DEMO02' && item.events.some(e => e.kind === 'research'))
    return [{ letter: 'A', label: '基本面', text: '12 月 23 日立题 · 提价传得下去吗？' }]
  if (item.quote.symbol === 'DEMO03') {
    const orders = item.events.filter(e => e.kind === 'order')
    if (!orders.length) return []
    return [
      {
        letter: '主账户',
        label: '',
        text: '委托 1,400 股',
        start: orders[0],
        outcome: orders[1] ? { event: orders[1], text: '成交 700 股' } : undefined,
      },
    ]
  }
  const arrival = find('提醒送到总监')
  if (item.quote.symbol !== 'DEMO01' || !arrival) return []
  const assignment = find('派给 A、B')
  const decision = find('总监决定暂不买入')
  const rows: Track[] = teamLanes(item).map(({ letter, label, started, state, outcome }) => ({
    letter,
    label,
    start: started,
    text: started
      ? { A: '核对订单', B: '验证放量延续', C: '核实量价变化' }[letter] + (outcome ? '' : ' · ' + state)
      : letter === 'D'
        ? '未参与 · 仅用实验账户'
        : state,
    process: outcome ? '验证放量延续' : undefined,
    outcome: outcome ? { event: outcome, text: state } : undefined,
  }))
  if (replay || decision)
    rows.push(
      {
        letter: '总监',
        label: '',
        text: assignment ? '已分派 · 等待独立判断' : '已收到提醒 · 尚未分派',
        start: assignment ?? arrival,
        process: assignment ? '分派 A、B' : undefined,
        outcome: decision ? { event: decision, text: '暂不买入' } : undefined,
      },
      { letter: '主账户', label: '', text: '没有持有' },
    )
  return rows
}

export function MarketClock() {
  const d = useDesktop()
  const date = d.snapshot?.date
  return (
    <>
      <button id="time-display" title="选择演示时刻与回看" onClick={() => d.open('clock')}>
        {d.view.replay ? '回看' : '演示'} · {date} {d.at}
        <ChevronDown size={12} />
      </button>
      {!d.windows && !d.view.replay && d.at !== sessions.close && (
        <IconButton
          label={d.feed.playing ? '暂停演示' : '播放演示'}
          onClick={d.feed.playing ? d.feed.pause : d.feed.start}
        >
          {d.feed.playing ? (
            <Pause size={11} fill="currentColor" />
          ) : (
            <Play size={11} fill="currentColor" />
          )}
        </IconButton>
      )}
    </>
  )
}

export function QuoteHeader({ item }: { item: Detail }) {
  const d = useDesktop()
  const q = item.quote
  const diff = q.price - q.prevClose
  const rate = change(q.price, q.prevClose)
  const starred = d.groups[d.view.group]?.symbols.includes(q.symbol)
  const alert = d.prefs?.alerts.some(a => a.symbol === q.symbol && a.enabled)
  return (
    <div className="quote-area">
      <div className="security">
        <div className="security-label">
          <button title={q.symbol + ' · 查看公司资料'} onClick={() => d.side('facts')}>
            <h1>{q.name}</h1>
          </button>
          <button
            id="why-button"
            aria-label="为什么"
            aria-keyshortcuts="W"
            aria-pressed={d.view.side === 'why'}
            className="why-button"
            onClick={() => d.side('why')}
          >
            为什么 <kbd>W</kbd>
          </button>
          <span className="symbol">{q.symbol}</span>
          {!d.view.replay && (
            <>
              <IconButton
                label={starred ? '移出当前自选' : '加入当前自选'}
                disabled={d.saving}
                onClick={() => void d.star(q.symbol)}
              >
                <Star size={14} fill={starred ? 'currentColor' : 'none'} />
              </IconButton>
              <IconButton label="设置提醒" onClick={() => d.open('alerts')}>
                <Bell size={14} fill={alert ? 'currentColor' : 'none'} />
              </IconButton>
            </>
          )}
        </div>
        <div
          className="price-line"
          data-testid="headline"
          aria-label={q.name + ' ' + price(q.price) + ' 元，' + percent(rate) + '，' + d.at}
        >
          <strong>{price(q.price)}</strong>
          <span className={tone(diff)}>
            {diff > 0 ? '+' : ''}
            {price(diff)}
          </span>
          <span className={tone(diff)}>{percent(rate)}</span>
        </div>
      </div>
      {d.compare ? null : (
        <div className="quote-fields">
          {[
            ['今开', price(item.open)],
            ['最高', price(item.high)],
            ['成交额', money(item.amount)],
            ['换手', price(item.turnover) + '%'],
            ['昨收', price(q.prevClose)],
            ['最低', price(item.low)],
            ['均价', price(item.average)],
            ['涨停', price(item.limitUp)],
          ].map(([label, value]) => (
            <div key={label}>
              <span>{label}</span>
              <b>{value}</b>
            </div>
          ))}
        </div>
      )}
      <div className="quote-context">
        <MarketClock />
        <span className="spacer" />
        <span>成交量 {lots(item.volume)} 手</span>
        <span className="trade-time">报价 {q.time}</span>
      </div>
    </div>
  )
}

export function Market() {
  // Keep the last confirmed scale through the short gap between two reads.
  const lastScale = useRef<number | null>(null)
  const lastSymbol = useRef<string | null>(null)
  const d = useDesktop()
  const { current, item, data, feed, view, at, indicators, compare } = d
  const focus = useComparisonFocus()
  if (!item || !feed.frame)
    return (
      <div className="busy" role="status">
        {feed.error ? '本次资料未能核对。' : '正在读取' + (current?.name ?? '行情') + '…'}
      </div>
    )
  const tracks = getTracks(item, view.replay)
  const ma = indicators.filter(k => k.startsWith('ma'))
  return (
    <>
      {compare ? (
        <ComparisonHeader focus={focus}>
          <MarketClock />
        </ComparisonHeader>
      ) : (
        <QuoteHeader item={item} />
      )}
      {feed.frame.missing && (
        <div className="missing-data" role="status">
          <span>{feed.frame.missing}</span>
          <button
            className="link"
            onClick={() => {
              d.remember('原股分时')
              d.update({ symbol: 'DEMO01', period: 'day' })
            }}
          >
            看澄远动力日 K 示例
          </button>
          <button className="link" onClick={() => d.update({ period: '1d' })}>
            知道了
          </button>
        </div>
      )}
      {!compare && ma.length > 0 && (
        <div className="indicator-strip">
          {ma.map(k => (
            <button key={k} onClick={() => d.open('indicators')}>
              <i style={{ background: movingColors[['ma5', 'ma10', 'ma20'].indexOf(k)] }} />
              {indicatorLabel[k]}
            </button>
          ))}
        </div>
      )}
      {item.bars.length ? (
        <FinancialChart
          data={data}
          viewScope={[
            view.library,
            feed.frame.snapshot.dataset,
            feed.frame.snapshot.date,
            view.replay ? 'replay' : 'current',
          ].join('/')}
          persistView={!d.windows && !view.replay}
          period={feed.frame.period}
          at={at}
          date={feed.frame.snapshot.date}
          replay={view.replay}
          theme={d.theme}
          indicators={indicators}
          highlight={focus.active}
          tracks={tracks}
          onSeek={d.seek}
          onScale={d.scaleNotice}
          lastScale={lastScale}
          lastSymbol={lastSymbol}
          onTable={() => d.open('table')}
          onTrackList={() => d.open('tracks')}
          onTrackRecord={event => d.open('source', { event })}
          onClock={() => d.open('clock')}
          onEvent={events => d.open('events', { events })}
        />
      ) : (
        <div className="busy">这个时点尚无可用的图表记录。</div>
      )}
      {compare && <ComparisonTable focus={focus} />}
    </>
  )
}
