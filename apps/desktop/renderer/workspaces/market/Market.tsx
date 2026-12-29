import { useRef } from 'react'
import { Bell, ChevronDown, Pause, Play, Star, X } from 'lucide-react'
import { change, FinancialChart, indicatorLabel, movingColors, percent, price } from '@stock/charts'
import { IconButton } from '@stock/ui'
import type { Detail } from '@stock/contracts'
import { useDesktop } from '../../stores/session'
import { sessions } from '../../stores/selection'
import './market.css'

export function money(n: number) {
  return n >= 1e8 ? (n / 1e8).toFixed(2) + ' 亿' : n >= 1e4 ? (n / 1e4).toFixed(2) + ' 万' : n.toFixed(2)
}

export const lots = (shares: number) => (shares / 100).toLocaleString('zh-CN')
export const tone = (n: number) => (n > 0 ? 'up' : n < 0 ? 'down' : '')

function getTracks(item: Detail, replay: boolean, open: () => void) {
  const seen = (title: string) => item.events.find(e => e.title === title)?.time.slice(-8)
  const first = seen('A、B 开始研究')
  const c = seen('C 开始研究')
  const decision = seen('总监决定暂不买入')
  const assignment = seen('派给 A、B')
  const arrival = seen('提醒送到总监')
  if (item.quote.symbol === 'DEMO02' && item.events.some(e => e.kind === 'research')) {
    return [{ letter: 'A', label: '基本面', text: '12 月 23 日立题 · 提价传得下去吗？', action: open }]
  }
  if (item.quote.symbol === 'DEMO03' && item.events.some(e => e.kind === 'order')) {
    return [
      {
        letter: '主账户',
        label: '',
        text: item.reason,
        start: seen('模拟买入委托 1,400 股'),
        action: open,
      },
    ]
  }
  if (item.quote.symbol !== 'DEMO01' || !arrival) return []
  const rows = [
    { letter: 'A', label: '基本面', text: first ? '在读订单公告' : '还没开始', start: first },
    {
      letter: 'B',
      label: '量化交易',
      text: seen('B 队策略未过线') ? '策略未过线' : first ? '在找相似的放量' : '还没开始',
      start: first,
    },
    { letter: 'C', label: '自主综合', text: c ? '在研究' : '没有研究', start: c },
    { letter: 'D', label: '创新实验室', text: '没有研究，只用实验账户', start: undefined },
  ]
  if (replay || decision)
    rows.push(
      {
        letter: '总监',
        label: '',
        text: decision
          ? '暂不买入'
          : first
            ? '等待独立判断'
            : assignment
              ? '派给 A、B'
              : '提醒刚收到，还没派',
        start: arrival,
      },
      { letter: '主账户', label: '', text: '没有持有', start: undefined },
    )
  return rows.map(row => ({ ...row, action: open }))
}

function Comparison() {
  const d = useDesktop()
  return (
    <div className="comparison" aria-label="同尺度比较">
      {d.data.map((v, i) => (
        <button
          key={v.quote.symbol}
          aria-pressed={d.highlight === v.quote.symbol}
          onMouseEnter={() => d.setHighlight(v.quote.symbol)}
          onMouseLeave={() => d.setHighlight('')}
          onFocus={() => d.setHighlight(v.quote.symbol)}
          onBlur={() => d.setHighlight('')}
          onClick={() => d.setHighlight(d.highlight === v.quote.symbol ? '' : v.quote.symbol)}
        >
          <svg aria-hidden width="24" height="9">
            <path
              d="M0 5H24"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeDasharray={['none', '5 3', '1 3', '7 3 1 3'][i]}
            />
          </svg>
          {v.quote.name}
          <b className={tone(v.quote.price - v.quote.prevClose)}>
            {percent(change(v.quote.price, v.quote.prevClose))}
          </b>
        </button>
      ))}
      <span className="spacer" />
      <button className="link" onClick={() => d.selectComparison([])}>
        <X size={13} />
        退出比较
      </button>
    </div>
  )
}

export function QuoteHeader({ item }: { item: Detail }) {
  const d = useDesktop()
  const q = item.quote
  const diff = q.price - q.prevClose
  const rate = change(q.price, q.prevClose)
  const starred = d.groups[d.view.group]?.symbols.includes(q.symbol)
  const alert = d.prefs?.alerts.some(a => a.symbol === q.symbol && a.enabled)
  const date = d.snapshot?.date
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
  if (!item || !feed.frame)
    return (
      <div className="busy" role="status">
        {feed.error ? '本次资料未能核对。' : '正在读取' + (current?.name ?? '行情') + '…'}
      </div>
    )
  const tracks = getTracks(item, view.replay, () => d.open('tracks'))
  const ma = indicators.filter(k => k.startsWith('ma'))
  return (
    <>
      <QuoteHeader item={item} />
      {compare && <Comparison />}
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
          period={feed.frame.period}
          at={at}
          date={feed.frame.snapshot.date}
          replay={view.replay}
          theme={d.theme}
          indicators={indicators}
          highlight={d.highlight}
          tracks={tracks}
          onSeek={d.jump}
          onScale={d.scaleNotice}
          lastScale={lastScale}
          lastSymbol={lastSymbol}
          onTable={() => d.open('table')}
          onTrackList={() => d.open('tracks')}
          onClock={() => d.open('clock')}
          onEvent={events => d.open('events', { events })}
        />
      ) : (
        <div className="busy">这个时点尚无可用的图表记录。</div>
      )}
    </>
  )
}
