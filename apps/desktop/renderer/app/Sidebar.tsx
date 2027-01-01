import { memo, useLayoutEffect, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  Search,
  BellRing,
  TableProperties,
  Monitor,
  PanelLeft,
  Plus,
  Settings2,
  X,
} from 'lucide-react'
import type { Quote } from '@stock/contracts'
import { IconButton, MoonMark, Segmented } from '@stock/ui'
import { Sparkline, change, percent, price } from '@stock/charts'
import { openLocal, openSettings, useDesktop } from '../stores/session'
import { move, workspaces } from '../stores/selection'

const decimal = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const Watch = memo(function Watch({
  q,
  chosen,
  at,
  comparison,
  select,
  drop,
  index,
  onManage,
  locked,
}: {
  q: Quote
  chosen: boolean
  at: string
  comparison: boolean
  index: number
  locked: boolean
  select: () => void
  drop: (from: number) => void
  onManage: () => void
}) {
  const [over, mark] = useState(false)
  const rate = change(q.price, q.prevClose)
  return (
    <button
      id={'watch-' + q.symbol}
      data-watch={q.symbol}
      data-testid={'watch-' + q.symbol}
      className={'watch-row' + (over ? ' targeted' : '')}
      role="option"
      tabIndex={chosen ? 0 : -1}
      aria-selected={chosen}
      title={q.name + ' · ' + q.symbol + ' · ' + q.time}
      aria-label={
        q.name + ' ' + q.symbol + ' ' + price(q.price) + ' 元 ' + percent(rate) + ' 截至 ' + at
      }
      onClick={select}
      onContextMenu={e => {
        e.preventDefault()
        onManage()
      }}
      draggable={!locked}
      onDragStart={e => {
        e.dataTransfer.setData('application/stock-row', String(index))
        e.dataTransfer.effectAllowed = 'move'
      }}
      onDragOver={e => {
        e.preventDefault()
        mark(true)
      }}
      onDragLeave={() => mark(false)}
      onDrop={e => {
        e.preventDefault()
        mark(false)
        const value = e.dataTransfer.getData('application/stock-row')
        if (value !== '') drop(Number(value))
      }}
    >
      <span className="truncate">
        {comparison && <i className="comparison-mark" />}
        {q.name}
      </span>
      <Sparkline quote={q} at={at} />
      <span className="last-price">{price(q.price)}</span>
      <span className={rate > 0 ? 'up' : rate < 0 ? 'down' : ''}>{percent(rate)}</span>
    </button>
  )
})

function Watchlist({ floating }: { floating: boolean }) {
  const d = useDesktop()
  const ref = useRef<HTMLDivElement>(null)
  const size = d.config.text === 130 ? 42 : 34
  const virtual = d.rows.length > 70
  const list = useVirtualizer({
    count: d.rows.length,
    getScrollElement: () => ref.current,
    estimateSize: () => size,
    getItemKey: index => d.rows[index]!.symbol,
    enabled: virtual,
    overscan: 6,
  })
  const active = d.rows.findIndex(q => q.symbol === d.view.symbol)
  useLayoutEffect(() => {
    if (active >= 0 && virtual) list.scrollToIndex(active, { align: 'auto' })
  }, [active, virtual, list])
  const display = (q: Quote, i: number) => (
    <Watch
      key={q.symbol}
      q={q}
      chosen={i === active}
      index={i}
      at={d.at}
      comparison={d.view.compared.includes(q.symbol)}
      locked={d.saving || d.view.replay}
      select={() => {
        d.select(q.symbol)
        if (floating) d.setLeftOpen(false)
      }}
      onManage={() => d.open('manage', { symbol: q.symbol })}
      drop={from => {
        const groups = d.groups.map((g, index) =>
          index !== d.view.group ? g : { ...g, symbols: move(g.symbols, from, i) },
        )
        void d.setGroups(groups)
      }}
    />
  )
  return (
    <div className="watch-scroll" ref={ref} role="listbox" aria-label="自选股票">
      {virtual ? (
        <div style={{ height: list.getTotalSize(), position: 'relative' }}>
          {list.getVirtualItems().map(row => (
            <div key={row.key} style={{ position: 'absolute', width: '100%', top: row.start }}>
              {display(d.rows[row.index]!, row.index)}
            </div>
          ))}
        </div>
      ) : (
        d.rows.map(display)
      )}
    </div>
  )
}

export function HomeShortcuts() {
  const d = useDesktop()
  return (
    <nav className="home-shortcuts" aria-label="看盘快捷入口">
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => d.open('quotes', { quoteStart: 'names' })}
      >
        <Search size={16} aria-hidden />
        按名称找代码
      </button>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => d.open('quotes', { quoteStart: 'table' })}
      >
        <TableProperties size={16} aria-hidden />
        沪深收盘表
      </button>
      <button type="button" aria-haspopup="dialog" onClick={() => d.open('quick-delay')}>
        <BellRing size={16} aria-hidden />B 队提醒延迟<small>模拟</small>
      </button>
    </nav>
  )
}
export function Strip({ pinCount }: { pinCount: number | null }) {
  const d = useDesktop()
  return (
    <div className="strip">
      <button className="link" onClick={() => d.setLeftOpen(true)}>
        <MoonMark size={23} />
        {d.library === 'demo' ? '演示' : pinCount ? '个人' : '自选'} <ChevronDown size={14} />
      </button>
      <div className="strip-stocks">
        {d.rows.map(q => (
          <button
            key={q.symbol}
            id={'watch-' + q.symbol}
            className="button"
            aria-pressed={d.view.symbol === q.symbol}
            onClick={() => d.select(q.symbol)}
          >
            {q.name} <span className={q.price >= q.prevClose ? 'up' : 'down'}>{price(q.price)}</span>
          </button>
        ))}
      </div>
      <IconButton
        label={pinCount !== null ? '管理行情收藏' : '添加自选'}
        onClick={() => d.open(pinCount !== null ? 'quotes' : 'search')}
      >
        <Plus size={16} />
      </IconButton>
    </div>
  )
}
export function Sidebar({
  floating = false,
  pinCount,
}: {
  floating?: boolean
  pinCount: number | null
}) {
  const d = useDesktop()
  const { view, library, snapshot, rows, groups } = d
  const ready = d.ready && snapshot
  const groupName = groups[view.group]?.name || '自选'
  const groupLabel =
    pinCount === null ? groupName : groupName === '自选' ? '演示自选' : '演示 · ' + groupName
  const status = d.feed.connection
  const rises = d.quotes.filter(q => q.price > q.prevClose).length
  const declines = d.quotes.filter(q => q.price < q.prevClose).length
  return (
    <aside className={'sidebar pane' + (floating ? ' floating' : '')} aria-label="自选与市场">
      <header>
        <div className="brand">
          <MoonMark size={22} />
          <b>观潮</b>
          <button type="button" className="library" onClick={() => d.open('workspace')}>
            {library === 'demo' ? '演示' : '个人'} <ChevronDown size={12} />
          </button>
          <span className="spacer" />
          <IconButton label="多屏与副窗" id="multi-screen" onClick={() => d.open('windows')}>
            <Monitor size={15} />
          </IconButton>
          <IconButton label="外观与快捷键" onClick={() => d.open('appearance')}>
            <Settings2 size={15} />
          </IconButton>
          <IconButton
            label={floating ? '关闭侧栏' : '收起侧栏'}
            onClick={() => (floating ? d.setLeftOpen(false) : d.setHideBoth(true))}
          >
            {floating ? <X size={16} /> : <PanelLeft size={16} />}
          </IconButton>
        </div>
        <Segmented
          label="工作区"
          options={workspaces}
          value={view.workspace}
          onChange={workspace => {
            d.navigate(workspace)
            if (floating) d.setLeftOpen(false)
          }}
        />
      </header>
      {pinCount !== null && (
        <div className="side-real">
          <div className="group-title">
            <strong>行情收藏</strong>
            <span className="spacer" />
            <span className="small">{pinCount} 只</span>
            <IconButton label="收藏沪深股票" onClick={() => d.open('quotes')}>
              <Plus size={15} />
            </IconButton>
          </div>
          <button type="button" className="side-edit" onClick={() => d.open('quotes')}>
            {pinCount ? '管理行情收藏' : '收藏真实行情代码'} <ChevronRight size={14} aria-hidden />
          </button>
          <p>{pinCount ? '只保存代码，首页按页手查。' : '输入代码查价，或先查名称。'}</p>
          <HomeShortcuts />
        </div>
      )}
      <div className="group-title">
        <button className="link" title="管理自选与分组" id="group-menu" onClick={() => d.open('manage')}>
          <strong className="truncate">{groupLabel}</strong>
          <ChevronDown size={12} />
        </button>
        <span className="spacer" />
        <span className="small">{view.replay ? d.at : rows.length + ' 只'}</span>
        <IconButton label="管理自选与排序" onClick={() => d.open('manage')}>
          <ChevronsUpDown size={13} />
        </IconButton>
        <IconButton
          label={pinCount !== null ? '添加演示自选' : '添加自选'}
          onClick={() => d.open('search')}
        >
          <Plus size={15} />
        </IconButton>
      </div>
      {ready && !rows.length ? (
        <div className="watch-empty">
          <button className="link" onClick={() => d.open('search')}>
            <Plus size={14} />
            {pinCount !== null ? '搜索并添加演示股' : '搜索并添加股票'}
          </button>
          {pinCount !== null ? <p>演示自选与真实行情分开。</p> : <p>选择一只股票开始观察</p>}
        </div>
      ) : (
        <Watchlist floating={floating} />
      )}
      <div className="sidebar-bottom">
        {(library === 'demo' || view.symbol) && snapshot && (
          <button className="index-group" onClick={() => d.open('market')}>
            <span className="index-title">
              <strong>大盘</strong>
              <span
                className="breadth"
                aria-label={'演示样本上涨 ' + rises + ' 只，下跌 ' + declines + ' 只'}
              >
                <i style={{ flex: rises }} />
                <i style={{ flex: d.quotes.length - rises - declines }} />
                <i style={{ flex: declines }} />
              </span>
            </span>
            {snapshot.indices.map(q => (
              <span className="index-row" key={q.symbol}>
                <span>{q.name}</span>
                <span>{decimal.format(q.price)}</span>
                <span className={q.price > q.prevClose ? 'up' : q.price < q.prevClose ? 'down' : ''}>
                  {percent(change(q.price, q.prevClose))}
                </span>
              </span>
            ))}
          </button>
        )}
        <div className="sidebar-status">
          <button data-testid="clock" onClick={() => d.open('clock')}>
            {view.replay
              ? '最后报价'
              : pinCount !== null
                ? '演示报价'
                : d.at >= '15:00:00'
                  ? '已收盘 · 报价'
                  : '报价'}
            <span>{ready ? (d.current?.time ?? '暂未选择') : '待连接'}</span>
          </button>
          <button onClick={openSettings} id="settings-backend">
            后台{' '}
            <span>
              {!ready || status === 'offline'
                ? '等待连接'
                : status === 'recovering'
                  ? '核对中'
                  : '已连接'}{' '}
              <ChevronRight size={12} />
            </span>
          </button>
          <button onClick={openSettings} id="settings-data">
            数据{' '}
            <span>
              {view.symbol || library === 'demo' ? '演示' : pinCount !== null ? '首页手查' : '离线资料'}
            </span>
          </button>
          {library === 'personal' && d.windows === null && !view.replay && (
            <button
              id="open-local-history"
              onClick={() => openLocal()}
              aria-label="本机历史日线与模型核验"
            >
              本机历史日线
              <ChevronRight size={12} />
            </button>
          )}
        </div>
      </div>
    </aside>
  )
}
