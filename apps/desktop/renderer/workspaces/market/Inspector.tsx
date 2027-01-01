import { useLayoutEffect, useRef } from 'react'
import { ChevronRight, ExternalLink, PanelRight, X } from 'lucide-react'
import { IconButton, Row, Segmented } from '@stock/ui'
import { change, percent, price } from '@stock/charts'
import type { Level, MarketEvent } from '@stock/contracts'
import { focusAt, useDesktop } from '../../stores/session'
import { Cost, pp } from '../review/Cost'
import { tabs } from '../../stores/selection'
import { preserveInspectorScroll } from './inspectorScale'
import { lots, tone } from './Market'

function TimeEvent({ event }: { event: MarketEvent }) {
  const d = useDesktop()
  return (
    <button className="time-event" onClick={() => d.open('source', { event })}>
      <time>
        {event.catalogue
          ? event.catalogue.publishedDate.slice(5)
          : event.time.startsWith(d.snapshot?.date || '')
            ? event.time.slice(11, 16)
            : event.time.slice(5, 10)}
      </time>
      <span>{event.title}</span>
    </button>
  )
}

function Depth() {
  const d = useDesktop()
  const info = d.item!
  const { quote: q, bids, asks, trades } = info
  const maximum = Math.max(1, ...asks.concat(bids).map(x => x.volume))
  function row(level: Level, label: string) {
    return (
      <div className="level" key={label}>
        <span>{label}</span>
        <strong>{price(level.price)}</strong>
        <span className="level-size" title={level.volume.toLocaleString('zh-CN') + ' 股'}>
          <i style={{ width: (96 * level.volume) / maximum + '%' }} />
          {lots(level.volume)}
        </span>
      </div>
    )
  }
  const events = info.events
    .filter(e => e.kind === 'announcement' || e.kind === 'alert')
    .slice(0, 2)
    .reverse()
  const orders = info.events.filter(e => e.kind === 'order')
  return (
    <div className="depth">
      <section aria-label="五档盘口，委托量单位手">
        {!asks.length && bids.length > 0 && (
          <p className="muted">{q.price === info.limitUp ? '涨停 · 卖盘无报价' : '卖盘无报价'}</p>
        )}
        {asks.map((level, i) => row(level, '卖 ' + (i + 1))).reverse()}
        <div className="level-current">
          <span>现价</span>
          <b className={tone(q.price - q.prevClose)}>{price(q.price)}</b>
        </div>
        {bids.map((level, i) => row(level, '买 ' + (i + 1)))}
        {!bids.length && asks.length > 0 && <p className="muted">买盘无报价</p>}
        {!bids.length && !asks.length && <p className="muted">当前没有可用盘口。</p>}
      </section>
      {trades.length > 0 && (
        <section>
          <h4>
            逐笔成交<span>手</span>
          </h4>
          {trades.map((trade, i) => (
            <div key={i} className="trade-row">
              <time>{trade.time}</time>
              <span>{price(trade.price)}</span>
              <span className={trade.side === 'buy' ? 'up' : trade.side === 'sell' ? 'down' : ''}>
                {lots(trade.volume)}
              </span>
            </div>
          ))}
        </section>
      )}
      {events.length > 0 && (
        <section>
          <button className="link" onClick={() => d.open('events')}>
            <strong>事件</strong>
            <ChevronRight size={12} />
          </button>
          {events.map(event => (
            <TimeEvent key={event.eventId} event={event} />
          ))}
        </section>
      )}
      <section>
        <h4>主模拟账户</h4>
        <div className="account-summary">
          <span>
            {orders.length ? info.reason : q.symbol === 'DEMO01' ? '没有持有，也没有委托' : '没有委托'}
          </span>
          <button className="button" id="reason" onClick={() => d.side('why')}>
            看原因
          </button>
        </div>
      </section>
    </div>
  )
}

function Facts() {
  const d = useDesktop()
  const item = d.item!
  const releases = item.events.filter(e => e.kind === 'announcement')
  return (
    <>
      <section>
        <div className="detail-title">
          <h2>{item.quote.name}</h2>
          <span>{item.quote.symbol}</span>
        </div>
        <p>{item.profile}</p>
        <Row name="行业">{item.industry}</Row>
        <Row name="最新报价">{item.quote.time}</Row>
        <Row name="成交量">{lots(item.volume)} 手</Row>
        <Row name="涨跌停">
          {price(item.limitUp)} / {price(item.limitDown)}
        </Row>
      </section>
      <section>
        <h4>公司公告</h4>
        {releases.length ? (
          releases.map(event => <TimeEvent key={event.eventId} event={event} />)
        ) : (
          <p>截至此时暂无可用公告。</p>
        )}
      </section>
      <section>
        <h4>
          财务摘要<span>{item.financials[0]?.date}</span>
        </h4>
        {item.financials.some(row => row.correction) && (
          <p className="muted">已按更正公告更新。查看资料来源可回到更正前。</p>
        )}
        {item.financials.map(row => (
          <Row name={row.label} key={row.label}>
            {row.value}
          </Row>
        ))}
        <button id="facts-source" className="link" onClick={() => d.open('source')}>
          查看资料来源 <ExternalLink size={13} />
        </button>
      </section>
      <section>
        <h4>行情依据</h4>
        <p>演示行情 · 不复权。虚构公司与合成成交，仅供看盘练习。</p>
        <button className="link" onClick={() => d.open('table')}>
          查看图表数据表 <ChevronRight size={13} />
        </button>
      </section>
    </>
  )
}

function Why() {
  const d = useDesktop()
  const { reason, evidence, quote, events, trial } = d.item!
  const main = quote.symbol === 'DEMO01'
  const orders = events.some(e => e.kind === 'order')
  const research = events.some(e => e.kind === 'research')
  const happened = events.filter(e => e.kind !== 'announcement')
  const current = events.find(e => e.time.endsWith('10:33:01'))
  const first = d.at >= '10:33:01' && d.at < '10:33:05' && main
  const minute = main && events.find(e => e.time.endsWith('10:33:00') && e.kind === 'alert')
  const automatic = !!minute
  return (
    <div className="explanation" data-testid="why-panel">
      <section>
        <div className="detail-title">
          <h2>
            {orders
              ? events.filter(e => e.kind === 'order').length > 1
                ? '为什么只成交一部分'
                : '委托进度'
              : main
                ? '为什么没下单'
                : '为什么'}
          </h2>
          <time>{d.at}</time>
        </div>
        <h3 className="conclusion">{reason}</h3>
        {first ? (
          <p>{evidence[0]}</p>
        ) : (
          !automatic && (
            <div className="evidence">
              {evidence.map((line, i) => (
                <p key={i}>{line}</p>
              ))}
            </div>
          )
        )}
        {orders && (
          <button className="button" id="why-order" onClick={() => d.open('order')}>
            查看委托 <ChevronRight size={13} />
          </button>
        )}
        {quote.symbol === 'DEMO02' && research && (
          <button id="why-topic" className="button" onClick={() => d.open('topic')}>
            看这项研究 <ChevronRight size={13} />
          </button>
        )}
        {!orders && !main && !research && (
          <div className="inline-actions">
            <button className="button" onClick={() => d.side('facts')}>
              查公告
            </button>
            {!d.view.replay && (
              <button className="button" onClick={() => d.open('alerts')}>
                设提醒
              </button>
            )}
          </div>
        )}
      </section>
      {trial && d.view.workspace !== 'experiments' && (
        <section className="why-cost">
          <h4>{trial.strategy}</h4>
          <p>
            扣费前领先 {pp(trial.grossBp - trial.benchmarkBp)} 个百分点，费用合计{' '}
            {pp(trial.grossBp - trial.netBp)} 个百分点。
          </p>
          <Cost trial={trial} />
          <button
            className="button"
            id="why-experiment"
            onClick={() => {
              d.navigate('experiments', '为什么没下单')
              focusAt('experiment-cost')
            }}
          >
            去实验查看成本 <ChevronRight size={13} />
          </button>
        </section>
      )}
      <section>
        <h4>这一刻能看到的</h4>
        <dl className="known">
          <dt>行情</dt>
          <dd>
            {price(quote.price)}，{percent(change(quote.price, quote.prevClose))}
          </dd>
          {minute && (
            <>
              <dt>这分钟</dt>
              <dd>
                {evidence.find(line => line.startsWith('10:32 这一分钟成交')) ?? minute.description}
              </dd>
            </>
          )}
          {events
            .filter(e => e.kind === 'announcement')
            .map(event => (
              <div key={event.time} className="known-release">
                <dt>公告</dt>
                <dd>
                  <button onClick={() => d.open('source', { event })}>
                    {event.time.slice(5, 10)} {event.title.replace(/^公告：/, '')}
                  </button>
                </dd>
              </div>
            ))}
          <dt>账户</dt>
          <dd>{orders ? reason : main ? '没有持有澄远动力' : '暂无模拟委托'}</dd>
        </dl>
        {automatic &&
          !first &&
          evidence
            .filter(
              line =>
                !line.startsWith('10:32') &&
                !line.startsWith('12 月') &&
                !(trial && line.startsWith(trial.strategy)),
            )
            .map(line => <p key={line}>{line}</p>)}
      </section>
      {happened.length > 0 && (
        <section>
          <h4>走到了哪一步</h4>
          <div className="event-rail">
            {happened.map(event => (
              <button key={event.time} onClick={() => d.open('source', { event })}>
                <time>
                  {event.time.startsWith(d.snapshot!.date)
                    ? event.time.slice(11, 16)
                    : event.time.slice(5, 10)}
                </time>
                <i />
                <span>{event.title.startsWith('一分钟成交') ? '10:32 这一分钟收齐' : event.title}</span>
                {event === current && <span className="muted">1 秒后</span>}
              </button>
            ))}
          </div>
          {current && !first && !d.windows && (
            <button
              className="button"
              id="why-replay"
              onClick={() => d.jump('10:33:01', '为什么没下单')}
            >
              回到 10:33:01 <ChevronRight size={13} />
            </button>
          )}
        </section>
      )}
      {main && automatic && (
        <section>
          <h4>还要核实</h4>
          <p>合同与放量之间的因果关系待验证。还需核对交付进度及相似事件的后续表现。</p>
        </section>
      )}
    </div>
  )
}

export function Inspector({ pinCount }: { pinCount: number | null }) {
  const d = useDesktop()
  const root = useRef<HTMLElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const floating = d.collapsed
  useLayoutEffect(() => {
    if (!floating) return
    const before = document.activeElement
    const panel = root.current!
    const others = [...document.querySelectorAll<HTMLElement>('.desktop > .center, .desktop > .sidebar')]
    for (const node of others) node.inert = true
    panel.querySelector<HTMLElement>('[aria-checked=true]')?.focus()
    return () => {
      for (const node of others) node.inert = false
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true })
    }
  }, [floating])
  useLayoutEffect(() => {
    const panel = content.current
    if (!panel) return
    panel.scrollTop = 0
    return preserveInspectorScroll(panel)
  }, [d.view.library, d.view.side, d.view.symbol])
  const close = () => (floating ? d.dismissInfo() : d.setHideRight(true))
  return (
    <>
      {floating && <div className="drawer-cover" onClick={close} />}
      <aside
        ref={root}
        className={'inspector pane' + (floating ? ' drawer' : '')}
        aria-label="个股详情"
        role={floating ? 'dialog' : undefined}
        aria-modal={floating || undefined}
      >
        <header>
          <Segmented label="详情" options={tabs} value={d.view.side} onChange={d.side} />
          <IconButton label={floating ? '关闭详情' : '收起详情'} onClick={close}>
            {floating ? <X size={16} /> : <PanelRight size={16} />}
          </IconButton>
        </header>
        <div className="info-scroll" ref={content}>
          {d.item ? (
            d.view.side === 'depth' ? (
              <Depth />
            ) : d.view.side === 'facts' ? (
              <Facts />
            ) : (
              <Why />
            )
          ) : d.view.symbol ? (
            <div className="busy">正在核对资料…</div>
          ) : pinCount !== null ? (
            <div className="no-info">
              {d.view.side === 'depth' ? (
                <>
                  <h2>{pinCount ? '如何看收藏日线' : '第一次查价'}</h2>
                  {pinCount ? (
                    <p>在「我的行情」点查询。收到报价后，点任一有价格的行展开日线，用左右键逐日查看。</p>
                  ) : (
                    <>
                      <p>
                        输入沪深股票的 6 位代码，按回车查看返回价和日线。选中图表后可用左右键逐日查看。
                      </p>
                      <p>只有名称时，点「查看真实行情」查找代码。收藏后就能按页查价。</p>
                    </>
                  )}
                  <p>首页没有逐笔成交和五档盘口。</p>
                </>
              ) : d.view.side === 'facts' ? (
                <>
                  <h2>行情资料</h2>
                  <p>
                    首页用 A股数据 API 返回的原价日线。行情日和本机接收时间分列，不含公告与个股交易状态。
                  </p>
                  <p>在「查看真实行情」里另查原价和复权日线，可与自己的历史资料核对。</p>
                </>
              ) : (
                <>
                  <h2>为什么有缺项</h2>
                  {pinCount ? (
                    <p>同一页的行情日可能不同。未返回的代码保留空位，不据此判定停牌。</p>
                  ) : (
                    <p>最新一条可能来自前一个交易日。先看行情日，接收时间只表示何时到达本机。</p>
                  )}
                  <p>上一计划开市日缺记录时不计算涨跌幅。收到较早记录时，先核对行情日与开市安排。</p>
                </>
              )}
              <div className="soft-rule" />
              <p>
                <kbd>Ctrl Shift K</kbd> 管理收藏与单股查询
              </p>
              <p>首页报价仅供个人参考，不会进入团队、模型或提醒。</p>
            </div>
          ) : (
            <div className="no-info">
              <h2>个股详情</h2>
              <p>选择股票后，在这里核对盘口、公告和研究依据。</p>
              <div className="soft-rule" />
              <p>
                <kbd>↑</kbd> <kbd>↓</kbd> 切换自选股
              </p>
              <p>
                <kbd>W</kbd> 看当前股票的解释
              </p>
              <p>
                <kbd>←</kbd> <kbd>→</kbd> 回看相邻分钟
              </p>
              <button className="link" onClick={() => d.open('appearance')}>
                所有快捷键 <ChevronRight size={14} />
              </button>
            </div>
          )}
        </div>
      </aside>
    </>
  )
}
