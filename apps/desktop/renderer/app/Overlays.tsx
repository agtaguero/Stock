import { lazy, Suspense, useEffect, useState } from 'react'
import { Check, ChevronRight } from 'lucide-react'
import { Row, Segmented, Sheet } from '@stock/ui'
import { change, percent, price, seconds, stamp } from '@stock/charts'
import type { DetachedWindow, LinkMode, MarketEvent } from '@stock/contracts'
import { focusAt, openSettings, useDesktop } from '../stores/session'
import type { Layer } from '../stores/selection'
import { Manage, SearchSheet } from './Search'
import { ClockSheet, CompareSheet, DataTable, Indicators } from './ChartSheets'
import { tone } from '../workspaces/market/Market'
import { QuoteSheet } from '../quotes/QuoteSheet'
import { ResearchDesk } from '../research/ResearchDesk'
import { PilotSheet } from '../pilot/PilotSheet'
import { AlertSheet } from './AlertSheet'
import './overlays.css'

const QuickDelay = lazy(() =>
  import('../pilot/QuickDelay').catch(() => ({
    default: ({ close }: { close: () => void }) => (
      <Sheet title="B 队提醒延迟" onClose={close}>
        <p role="alert">无法载入离线样例，请检查应用是否完整。</p>
      </Sheet>
    ),
  })),
)
const IntakeSheet = lazy(() => import('../workspaces/review/IntakeSheet'))

function Appearance() {
  const d = useDesktop()
  const c = d.config
  return (
    <Sheet
      title="外观与快捷键"
      onClose={d.close}
      actions={
        <>
          <button className="link" onClick={() => d.open('windows')}>
            多屏与副窗
          </button>
          <span className="spacer" />
          <button className="button primary" onClick={d.close}>
            完成
          </button>
        </>
      }
    >
      <Row name="主题">
        <Segmented
          label="主题"
          value={c.theme}
          options={[
            ['light', '浅色'],
            ['dark', '深色'],
            ['system', '随系统'],
          ]}
          onChange={theme => d.configure({ ...c, theme })}
        />
      </Row>
      {d.view.replay && <p className="muted">正在回看。退出回看后使用所选主题。</p>}
      <Row name="文字">
        <Segmented
          label="文字大小"
          value={c.text === 130 ? 'large' : 'normal'}
          options={[
            ['normal', '100%'],
            ['large', '130%'],
          ]}
          onChange={value => d.configure({ ...c, text: value === 'large' ? 130 : 100 })}
        />
      </Row>
      <label className="check-row">
        <input
          type="checkbox"
          checked={c.reduced}
          onChange={e => d.configure({ ...c, reduced: e.target.checked })}
        />
        减少动态效果
      </label>
      <h3>键盘操作</h3>
      {[
        ['搜索股票、结论和设置', 'Ctrl K'],
        ['主窗口手动查询沪深行情', 'Ctrl Shift K'],
        ['切换工作区', 'Ctrl 1 – 4'],
        ['外观与快捷键', 'Ctrl ,'],
        ['切换自选股', '↑ ↓'],
        ['查看为什么', 'W'],
        ['比较自选', '空格'],
        ['前后一分钟', '← →'],
        ['前后一秒', 'Alt ← →'],
        ['相邻事件或观察点', 'Shift ← →'],
        ['逐层返回', 'Esc'],
      ].map(([action, key]) => (
        <Row key={key} name={action}>
          <kbd>{key}</kbd>
        </Row>
      ))}
    </Sheet>
  )
}

const modes = [
  ['follow', '跟随主窗'],
  ['symbol', '锁定证券'],
  ['time', '锁定时间'],
] as const
function DetachedWindows() {
  const [items, setItems] = useState<DetachedWindow[]>([])
  const [busy, setBusy] = useState<number>()
  const [message, setMessage] = useState('')
  const [revision, refresh] = useState(0)
  const d = useDesktop()
  useEffect(() => {
    let live = true
    void window.guanchao.detachedWindows().then(
      next => {
        if (live) setItems(next)
      },
      () => {
        if (live) setMessage('无法查看副窗，请重新打开多屏。')
      },
    )
    return () => {
      live = false
    }
  }, [revision])
  if (!items.length && !message) return null
  async function recall(id: number) {
    if (busy || d.feed.playing) return
    setBusy(id)
    setMessage('')
    try {
      await window.guanchao.recallWindow(id)
      setMessage('已按原证券、时刻和联动方式重开副窗。')
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '请重新查看副窗。')
    } finally {
      setBusy(undefined)
      refresh(n => n + 1)
    }
  }
  return (
    <section className="panel detached-windows" aria-label="找回副窗">
      {!!items.length && (
        <>
          <strong>拔掉屏幕后找不到副窗？</strong>
          <p className="muted">选中后会重开看盘副窗，保留证券、时刻和联动方式。其他视图会重置。</p>
        </>
      )}
      {items.map(({ id, state }, index) => (
        <div className="detached-item" key={id}>
          <span>
            副窗 {index + 1} ·{' '}
            {state
              ? [
                  state.cursor.symbol,
                  state.cursor.at,
                  modes.find(row => row[0] === state.mode)?.[1],
                ].join(' · ')
              : '暂未就绪'}
          </span>
          <button
            className="button"
            aria-label={'找回副窗 ' + (index + 1)}
            disabled={!!busy || !state || d.feed.playing}
            onClick={() => void recall(id)}
          >
            {id === busy ? '正在找回…' : '找回副窗'}
          </button>
        </div>
      ))}
      {(d.feed.playing || items.some(item => !item.state)) && (
        <p className="muted">
          请先暂停播放、关闭副窗弹层并等保存完成。{' '}
          <button className="link" disabled={!!busy} onClick={() => refresh(n => n + 1)}>
            刷新副窗
          </button>
        </p>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  )
}

function Windows() {
  const d = useDesktop()
  const [mode, select] = useState<LinkMode>(d.windows ?? 'follow')
  const explanation = {
    follow: '主窗口切换股票或时间时一起更新。',
    symbol: '保持本窗选定的股票，时间跟随主窗口。',
    time: '保持本窗观察时刻，股票跟随主窗口。',
  }
  return (
    <Sheet
      title="多屏与副窗"
      onClose={d.close}
      actions={
        <>
          <button className="link" onClick={d.close}>
            取消
          </button>
          <span className="spacer" />
          <button
            className="button primary"
            disabled={!d.current}
            onClick={() => {
              d.changeLink(mode)
              d.clear()
            }}
          >
            {d.windows ? '应用' : '新开副窗'} · {modes.find(row => row[0] === mode)?.[1]}
          </button>
        </>
      }
    >
      <p className="muted">
        {d.current ? d.current.name + ' · ' + d.at + ' · 演示行情' : '请先选择股票。'}
      </p>
      <div className="panel">
        <Segmented label="联动方式" value={mode} options={modes} onChange={select} />
      </div>
      <p>{explanation[mode]}</p>
      <p className="muted">副窗只接收主窗的选择。可将副窗移至另一块屏幕。</p>
      {!d.windows && <DetachedWindows />}
    </Sheet>
  )
}

function EventList({ layer }: { layer: Layer }) {
  const d = useDesktop()
  const events = layer.events ?? d.item?.events ?? []
  const [index, select] = useState(0)
  return (
    <Sheet
      title={layer.name === 'tracks' ? '演示轨道' : '事件记录'}
      onClose={d.close}
      description={(d.current?.name ?? '') + ' · 截至 ' + d.at + ' · 上海时间'}
    >
      {!events.length && <p className="muted">截至此时没有可用事件。</p>}
      {events.map((event, i) => (
        <button
          key={event.eventId}
          className="event-choice"
          data-first={i === 0 || undefined}
          tabIndex={index === i ? 0 : -1}
          aria-current={index === i}
          onFocus={() => select(i)}
          onClick={() => d.open('source', { event })}
          onKeyDown={e => {
            const delta = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: -1, ArrowDown: 1 }[e.key]
            if (!delta) return
            e.preventDefault()
            const next =
              delta > 0 ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling
            if (next instanceof HTMLButtonElement) next.focus()
          }}
        >
          <span>
            <time>
              {event.catalogue ? '目录可用 · ' : ''}
              {event.time}
            </time>
            <strong>{event.title}</strong>
            <span>{event.description}</span>
          </span>
          <ChevronRight size={14} />
        </button>
      ))}
      {layer.name === 'tracks' && (
        <button className="link" onClick={() => d.navigate('teams', '演示轨道')}>
          查看团队记录 <ChevronRight size={13} />
        </button>
      )}
    </Sheet>
  )
}

function Source({ event: requested }: { event?: MarketEvent }) {
  const d = useDesktop()
  // On return from replay, never show a historical entry from a different
  // stock or time while its confirmed snapshot is being restored.
  const event = requested && d.item?.events.find(e => e.eventId === requested.eventId)
  const revisions = d.item?.financials.filter(row => row.correction) ?? []
  return (
    <Sheet
      title={event?.title ?? '资料来源'}
      onClose={d.close}
      description={d.current?.name + ' · 演示资料'}
    >
      {requested && !event ? (
        <p>当前时点暂无这条记录。</p>
      ) : event ? (
        <>
          {event.catalogue ? (
            <>
              <h3>公告目录</h3>
              <Row name="披露日期">{event.catalogue.publishedDate} · 时分未知</Row>
              <Row name="系统取得">{event.catalogue.received}</Row>
              <Row name="校验可用">{event.time}</Row>
            </>
          ) : (
            <h3>可见时间 · {event.time}</h3>
          )}
          <p>{event.description}</p>
          {event.time.startsWith(d.snapshot?.date ?? '') && (
            <div className="panel">
              <button
                id="event-replay"
                className="button"
                onClick={() =>
                  d.jump(
                    event.time.slice(-8),
                    event.kind === 'announcement' ? '公告' : '事件记录',
                    event.kind === 'announcement' ? 'facts' : 'why',
                  )
                }
              >
                {event.catalogue ? '回看目录可用时 · ' : '回到 '}
                {event.time.slice(-8)}
              </button>
              {d.item?.trial?.eventId === event.eventId && (
                <button
                  id="event-cost"
                  className="button"
                  onClick={() => {
                    d.navigate('experiments', '验证记录')
                    focusAt('experiment-cost')
                  }}
                >
                  查看成本与样本 <ChevronRight size={14} />
                </button>
              )}
            </div>
          )}
        </>
      ) : (
        <>
          <h3>已披露财务数据</h3>
          {d.item?.financials.map(row => (
            <Row key={row.label} name={row.label}>
              {row.value}
            </Row>
          ))}
          <Row name="报告期">{d.item?.financials.at(0)?.date ?? '—'}</Row>
          {revisions.map(row => {
            const change = row.correction!
            const before = stamp(seconds(change.available) - 1)
            return (
              <div key={row.label} className="panel">
                <h3>
                  {row.label}更正 · 第 {change.revision} 版
                </h3>
                <Row name="原值">{change.previous}</Row>
                <Row name="更正后">{row.value}</Row>
                <Row name="更正披露">{change.published}</Row>
                <Row name="系统取得">{change.received}</Row>
                <Row name="校验可用">{change.available}</Row>
                {change.available.startsWith(d.snapshot?.date ?? '') && (
                  <div className="source-steps">
                    <button
                      className="button"
                      id={'before-' + row.label}
                      onClick={() => d.jump(before, '财报', 'facts')}
                    >
                      回看更正前 {before}
                    </button>
                    <button
                      className="button"
                      id={'after-' + row.label}
                      onClick={() => d.jump(change.available.slice(-8), '财报', 'facts')}
                    >
                      查看更正时 {change.available.slice(-8)}
                    </button>
                  </div>
                )}
              </div>
            )
          })}
        </>
      )}
      <h3>记录口径</h3>
      <p className="muted">本机离线样本，时间按上海时区。证券、公告及研究记录均为虚构。</p>
    </Sheet>
  )
}

function Content({ layer }: { layer: Layer }) {
  const d = useDesktop()
  const item = d.item
  switch (layer.name) {
    case 'intake':
      return !d.windows && d.view.library === 'demo' ? (
        <Suspense
          fallback={
            <Sheet title="线索从哪里来" onClose={d.close}>
              正在打开演示档案…
            </Sheet>
          }
        >
          <IntakeSheet key={d.view.at} initial={layer.intakeFocus} round={layer.intakeRound} />
        </Suspense>
      ) : null
    case 'pilot':
      return !d.windows && !d.view.replay ? <PilotSheet initial={layer.pilot} close={d.close} /> : null
    case 'quick-delay':
      return d.windows === null && !d.view.replay ? (
        <Suspense
          fallback={
            <Sheet title="B 队提醒延迟" onClose={d.close}>
              正在打开离线样例…
            </Sheet>
          }
        >
          <QuickDelay close={d.close} />
        </Suspense>
      ) : null
    case 'quotes':
      return d.windows === null && !d.view.replay ? (
        <QuoteSheet initial={layer.symbol} start={layer.quoteStart} close={d.close} />
      ) : null
    case 'research':
      return <ResearchDesk close={d.close} />
    case 'search':
      return <SearchSheet activeRow={layer.activeRow} />
    case 'manage':
      return <Manage symbol={layer.symbol} />
    case 'appearance':
      return <Appearance />
    case 'clock':
      return <ClockSheet />
    case 'table':
      return <DataTable />
    case 'indicators':
      return <Indicators />
    case 'compare':
      return <CompareSheet />
    case 'alerts':
      return <AlertSheet />
    case 'windows':
      return <Windows />
    case 'events':
    case 'tracks':
      return <EventList layer={layer} />
    case 'source':
      return <Source event={layer.event} />
    case 'summary': {
      const day = d.snapshot?.date
      const today = item?.events.filter(event => day && event.time.startsWith(day)) ?? []
      const alert = today.find(event => event.title === '提醒送到总监')
      return (
        <Sheet
          title="当日简报"
          onClose={d.close}
          description={item ? item.quote.name + ' · 演示 · 截至 ' + day + ' ' + d.at : '正在核对时点'}
          actions={
            alert &&
            !d.windows &&
            !d.view.replay && (
              <button
                id="brief-replay"
                data-first
                className="button primary"
                onClick={() => d.jump(alert.time.slice(-8), '简报')}
              >
                回到提醒送达时 · {alert.time.slice(-8)}
              </button>
            )
          }
        >
          {item && (
            <>
              <h3>{item.reason}</h3>
              {item.evidence.map((evidence, i) => (
                <p key={i}>{evidence}</p>
              ))}
              {today.length > 0 && (
                <section className="panel" aria-label="当日已知事件">
                  <h3>截至此时</h3>
                  {today.map(event => (
                    <Row key={event.time} name={event.time.slice(-8)}>
                      {event.title}
                    </Row>
                  ))}
                </section>
              )}
              {alert && (
                <p className="muted">下一步 · 对照订单披露前后的成交量，检查同行同期是否也放量。</p>
              )}
              <p className="muted">只读演示，按事件收到时间整理。未调用模型。</p>
            </>
          )}
        </Sheet>
      )
    }
    case 'order':
    case 'topic': {
      const order = layer.name === 'order'
      return (
        <Sheet
          title={order ? '主模拟账户 · 委托记录' : '研究记录'}
          onClose={d.close}
          description={d.current?.name + ' · 演示 · 截至 ' + d.at}
          actions={
            <button
              className="button primary"
              onClick={() => d.navigate(order ? 'accounts' : 'teams', '为什么')}
            >
              {order ? '去账户' : '去团队'}
            </button>
          }
        >
          <h3>{item?.reason}</h3>
          {order && <Row name="市场现价">{price(item?.quote.price ?? 0)} 元</Row>}
          {item?.evidence.map((text, i) => (
            <p key={i}>{text}</p>
          ))}
          {item?.events
            .filter(e => e.kind === (order ? 'order' : 'research'))
            .map(event => (
              <button
                key={event.time}
                className="event-choice"
                onClick={() => d.open('source', { event })}
              >
                <span>
                  <time>{event.time}</time>
                  <strong>{event.title}</strong>
                </span>
                <ChevronRight size={15} />
              </button>
            ))}
          <p className="muted">只读演示，不会发出真实委托或启动研究。</p>
        </Sheet>
      )
    }
    case 'market':
      return (
        <Sheet title="大盘" onClose={d.close} description={'演示样本 · ' + d.at}>
          <h3>指数</h3>
          {d.snapshot?.indices.map(q => (
            <Row name={q.name} key={q.symbol}>
              {price(q.price)}　
              <span className={tone(q.price - q.prevClose)}>
                {percent(change(q.price, q.prevClose))}
              </span>
            </Row>
          ))}
          <h3>样本内涨跌</h3>
          <Row name="上涨">{d.quotes.filter(q => q.price > q.prevClose).length} 只</Row>
          <Row name="平盘">{d.quotes.filter(q => q.price === q.prevClose).length} 只</Row>
          <Row name="下跌">{d.quotes.filter(q => q.price < q.prevClose).length} 只</Row>
          <button className="link" onClick={() => d.open('search')}>
            浏览演示证券 <ChevronRight size={13} />
          </button>
        </Sheet>
      )
    case 'workspace':
      return (
        <Sheet
          title="切换自选库"
          onClose={d.close}
          description="两个库的分组和提醒只用于离线演示。沪深真实行情在主窗口单独查询。"
        >
          {(
            [
              ['personal', '个人自选', '从空白列表开始'],
              ['demo', '体验演示', '查看虚构行情和研究轨道'],
            ] as const
          ).map(([library, name, description]) => (
            <button
              key={library}
              className="event-choice"
              onClick={() => (library === d.library ? d.close() : d.changeLibrary(library))}
            >
              <span>
                <strong>{name}</strong>
                <span>{description}</span>
              </span>
              {d.library === library ? <Check size={16} /> : <ChevronRight size={16} />}
            </button>
          ))}
        </Sheet>
      )
    case 'more':
    case 'diagnostics':
      return (
        <Sheet title="更多操作" onClose={d.close}>
          {!d.windows && !d.view.replay && (
            <button className="menu-row" onClick={() => d.open('quotes')}>
              沪深真实行情 <ChevronRight size={14} />
            </button>
          )}
          {!d.windows && !d.view.replay && (
            <button className="menu-row" onClick={() => d.open('pilot')}>
              投研演练 <ChevronRight size={14} />
            </button>
          )}
          {!d.windows && (
            <button className="menu-row" onClick={() => d.open('research')}>
              研究后台 <ChevronRight size={14} />
            </button>
          )}
          {(
            [
              ['clock', '演示与回看'],
              ['compare', '比较'],
              ['indicators', '指标'],
              ['table', '图表数据表'],
              ['events', '查看事件'],
              ['alerts', '设置提醒'],
              ['windows', '多屏与副窗'],
              ['manage', '管理自选与分组'],
              ['appearance', '外观与快捷键'],
              ['workspace', '切换自选库'],
            ] as const
          )
            .filter(([name]) => d.current || ['manage', 'appearance', 'workspace'].includes(name))
            .map(([name, label]) => (
              <button key={name} className="menu-row" onClick={() => d.open(name)}>
                {label}
                <ChevronRight size={14} />
              </button>
            ))}
          <button
            className="menu-row"
            onClick={() => {
              d.clear()
              openSettings()
            }}
          >
            后台与数据设置
            <ChevronRight size={14} />
          </button>
        </Sheet>
      )
  }
}

export function Overlays() {
  const d = useDesktop()
  return d.layers.map((layer, i) => <Content key={i + layer.name} layer={layer} />)
}
