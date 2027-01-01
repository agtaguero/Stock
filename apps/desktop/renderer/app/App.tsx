import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ChartCandlestick,
  ChevronRight,
  CircleAlert,
  Search,
  FlaskConical,
  UsersRound,
  Wallet,
} from 'lucide-react'
import { MoonMark } from '@stock/ui'
import { publishedQuoteYear, quoteSession, shanghaiStamp, type StartWindow } from '@stock/contracts'
import { DesktopContext, openLocal, openSettings, useDesktop, useSession } from '../stores/session'
import { workspaces } from '../stores/selection'
import { loadPins } from '../quotes/symbols'
import { HomeShortcuts, Sidebar, Strip } from './Sidebar'
import { Toolbar } from './Toolbar'
import { Market } from '../workspaces/market/Market'
import { Inspector } from '../workspaces/market/Inspector'
import { Archive } from '../workspaces/Archive'
import { Overlays } from './Overlays'
import './layout.css'
import '../pilot/entry.css'

const FirstQuote = lazy(() => import('../quotes/FirstQuote'))
const WatchDesk = lazy(() => import('../quotes/WatchDesk'))

function useKeys() {
  const d = useDesktop()
  // The previous render can be a loading frame with no current symbol.
  // Install the matching handler in the same commit as the visible headline.
  useLayoutEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        document.querySelector('dialog[open]')
      )
        return
      const element = event.target instanceof Element ? event.target : null
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        if (event.altKey) return
        event.preventDefault()
        if (event.shiftKey) {
          if (d.windows === null && !d.view.replay && !event.repeat) d.open('quotes')
          return
        }
        d.open('search')
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        d.escape()
        return
      }
      if (element?.closest('input,select,textarea,[contenteditable=true]')) return
      if (event.metaKey || event.ctrlKey) {
        if (event.key === ',') {
          event.preventDefault()
          d.open('appearance')
        } else if (/^[1-4]$/.test(event.key)) {
          event.preventDefault()
          d.navigate(workspaces[Number(event.key) - 1]![0])
        }
        return
      }
      if (event.key.toLowerCase() === 'w' && d.view.symbol && !event.repeat) {
        event.preventDefault()
        if (d.drawer && d.view.side === 'why') d.dismissInfo()
        else d.side('why')
        return
      }
      if (element?.closest('[role=radio],[role=tab],[role=menuitem]')) return
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        if (!d.rows.length) return
        event.preventDefault()
        const delta = event.key === 'ArrowUp' ? -1 : 1
        const idx = d.rows.findIndex(row => row.symbol === d.view.symbol)
        const next = (idx + delta + d.rows.length) % d.rows.length
        d.select(d.rows[next]!.symbol, true)
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        if (!d.current || d.windows === 'time') return
        event.preventDefault()
        d.step(event.key === 'ArrowLeft' ? -1 : 1, event.shiftKey, event.altKey)
      } else if (
        event.key === ' ' &&
        d.current &&
        (!element?.closest('button') || element.closest('[data-watch]'))
      ) {
        event.preventDefault()
        d.open('compare')
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [d])
}

// Date only. No timer or calendar grid is loaded before the empty screen is ready.
function HomeSession() {
  const read = () => shanghaiStamp(Date.now()).slice(0, 10)
  const [date, setDate] = useState(read)
  useEffect(() => {
    let timer: number
    function update() {
      window.clearTimeout(timer)
      const current = read()
      setDate(current)
      timer = window.setTimeout(
        update,
        Math.max(1000, Date.parse(current + 'T00:00:00+08:00') + 86400000 - Date.now() + 20),
      )
    }
    update()
    window.addEventListener('focus', update)
    document.addEventListener('visibilitychange', update)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', update)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])
  const label = !publishedQuoteYear(date) ? '日历范围外' : quoteSession(date) ? '计划开市' : '计划休市'
  return (
    <span>
      沪深 A 股 · 北京 {date} · {label} · 延迟行情
    </span>
  )
}

function EmptyMarket({ loading, pins }: { loading: boolean; pins: string[] }) {
  const {
    open,
    library,
    changeLibrary,
    snapshot,
    windows,
    view,
    layers,
    drawer,
    leftOpen,
    compact,
    hideBoth,
    failure,
  } = useDesktop()
  const area = view.workspace
  const visible = !layers.length && !drawer && !leftOpen
  if (area !== 'market') {
    const { Icon, title, copy, action } = {
      teams: {
        Icon: UsersRound,
        title: '还没有团队研究记录',
        copy: '选择有研究记录的证券，可查看各队的课题、进度和分歧。',
        action: '查看四队研究示例',
      },
      experiments: {
        Icon: FlaskConical,
        title: '还没有验证结果',
        copy: '实验会分开列出毛收益、费用、基准和样本限制。',
        action: '查看成本拆解示例',
      },
      accounts: {
        Icon: Wallet,
        title: '还没有模拟委托',
        copy: '可在这里核对委托限价、已成交股数和未成交部分。',
        action: '查看部分成交示例',
      },
    }[area]
    return (
      <section className="empty-desk">
        <div>
          <Icon size={33} strokeWidth={1.4} aria-hidden />
          <h1>{title}</h1>
          <p>{copy}</p>
          {!windows && (
            <button className="button primary" onClick={() => changeLibrary('demo', area)}>
              {action}
              <ChevronRight size={14} />
            </button>
          )}
          {area === 'teams' && !windows && (
            <button className="link" onClick={() => open('research')}>
              进入研究后台
            </button>
          )}
          <p className="muted">{windows ? '请在主窗口选择证券。' : '示例取自虚构的离线演示库。'}</p>
        </div>
      </section>
    )
  }
  return (
    <div
      className="empty-market"
      data-checking={loading || undefined}
      data-pinned={pins.length > 0 || undefined}
    >
      <div className="empty-horizon" aria-hidden="true">
        <span />
        <i />
        <i />
        <i />
      </div>
      <div className="empty-copy">
        {loading ? (
          <h1 role="status">正在核对本机资料…</h1>
        ) : (
          <h1>
            {pins.length
              ? '我的行情'
              : library === 'personal'
                ? '从第一只自选股开始'
                : '这一组还没有股票'}
          </h1>
        )}
        <p>
          {loading ? (
            '可以先查沪深 A 股延迟行情。'
          ) : windows ? (
            '按名称或代码搜索演示股票。'
          ) : pins.length ? (
            '沪深 A 股 · 手动查询 · 不自动刷新'
          ) : library === 'personal' && !view.replay ? (
            <HomeSession />
          ) : (
            '查询沪深 A 股延迟行情，或用虚构股票练习看盘。'
          )}
        </p>
        {!windows && !view.replay && (
          <button
            type="button"
            className="empty-search online-cta"
            title="沪深真实行情 · Ctrl Shift K"
            aria-keyshortcuts="Control+Shift+K"
            onClick={() => open('quotes')}
          >
            <ChartCandlestick size={18} /> 查看真实行情
            <span className="spacer" />
            <small>免密钥 · 手动查询</small>
            <ChevronRight size={15} />
          </button>
        )}
        {!loading &&
          !failure &&
          windows === null &&
          library === 'personal' &&
          !view.replay &&
          (compact || hideBoth) &&
          !leftOpen && <HomeShortcuts />}
        {!loading &&
          windows === null &&
          library === 'personal' &&
          !view.replay &&
          !pins.length &&
          visible && (
            <Suspense fallback={<div className="first-quote-placeholder" />}>
              <FirstQuote details={symbol => open('quotes', { symbol })} />
            </Suspense>
          )}
        {pins.length > 0 && visible && (
          <Suspense fallback={<p role="status">正在载入本机收藏…</p>}>
            <WatchDesk key={pins.join(',')} pins={pins} />
          </Suspense>
        )}
        {loading ? (
          <div className="empty-note">
            快捷键 <kbd>Ctrl Shift K</kbd>
          </div>
        ) : (
          <>
            {!windows && !view.replay && (
              <button type="button" className="empty-search pilot-start" onClick={() => open('pilot')}>
                <FlaskConical size={18} />
                <strong>投研演练</strong>
                <span className="spacer" />
                <small>B 队实验 · 模拟通知</small>
                <ChevronRight size={15} />
              </button>
            )}
            <button type="button" className="button demo-cta" onClick={() => open('search')}>
              <Search size={15} />
              搜索演示股 <kbd>Ctrl K</kbd>
            </button>
            {library === 'personal' && (
              <button className="button demo-cta" onClick={() => changeLibrary('demo')}>
                体验演示 <ChevronRight size={15} />
              </button>
            )}
            {!windows && (
              <button type="button" className="link import-cta" onClick={() => openLocal()}>
                导入本机日线 <ChevronRight size={14} />
              </button>
            )}
            <div className="empty-note">
              <span>{snapshot?.quotes.length || 0} 只虚构股票 · 仅离线演示</span>
              <span>演示库与个人自选分开保存</span>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function DisplayRecovery() {
  const d = useDesktop()
  const [mismatch, setMismatch] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => window.guanchao.onScaleMismatch(setMismatch), [])
  const frame = d.feed.frame
  const state = useRef<StartWindow>(null)
  const ready = !!frame && !!d.current && !!d.windows && d.ready
  const blocked = d.saving || d.feed.playing || d.layers.length > 0
  useLayoutEffect(() => {
    state.current = ready && !blocked && d.windows ? { cursor: frame.cursor, mode: d.windows } : null
  }, [ready, blocked, frame, d.windows])
  useEffect(() => window.guanchao.onWindowRead(() => state.current), [])
  useEffect(() => {
    if (!ready) return
    let previous = 0
    const confirm = () => {
      if (window.devicePixelRatio === previous) return
      previous = window.devicePixelRatio
      window.guanchao.confirmDisplay()
    }
    confirm()
    const ratio = window.matchMedia('(resolution: ' + window.devicePixelRatio + 'dppx)')
    ratio.addEventListener('change', confirm)
    window.addEventListener('resize', confirm)
    return () => {
      ratio.removeEventListener('change', confirm)
      window.removeEventListener('resize', confirm)
    }
  }, [ready])
  if (!mismatch || !d.windows) return null
  async function adapt() {
    if (!frame || !d.windows || busy || blocked) return
    setBusy(true)
    try {
      await window.guanchao.adaptWindow(frame.cursor, d.windows)
    } catch (e) {
      d.notify(e instanceof Error ? e.message : '已保留原副窗')
      setBusy(false)
    }
  }
  return (
    <div className="status-strip display-recovery" role="status">
      <span>移除屏幕后缩放仍未更新。可按当前证券、时刻与联动方式重开看盘。</span>
      <button className="link" disabled={!ready || busy || blocked} onClick={() => void adapt()}>
        {busy ? '正在适配…' : '重新适配副窗'}
      </button>
      <button className="link" disabled={busy} onClick={() => setMismatch(false)}>
        暂不处理
      </button>
    </div>
  )
}

function Shell() {
  const d = useDesktop()
  useKeys()
  const center = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (center.current) center.current.scrollTop = 0
  }, [d.view.workspace])
  const showSidebar = !d.compact && !d.hideBoth
  const status = d.feed.connection
  const loading = !d.ready || (!d.snapshot && !d.view.symbol)
  // Only the main process can establish the window role. No workspace data is
  // inferred while waiting for preferences and the first demo snapshot.
  const quick =
    d.windows === null &&
    !d.view.replay &&
    d.library === 'personal' &&
    !d.view.symbol &&
    d.view.workspace === 'market'
  // The editor writes only codes. Re-read them when the dialog closes. Quotes
  // stay within each home view and never enter the demo feed, history or preferences.
  const home = quick && !loading && !d.failure
  const pins = useMemo(() => (home ? loadPins() : []), [home, d.layers.length])
  const pinCount = home ? pins.length : null
  return (
    <div
      className={'desktop' + (d.compact ? ' compact' : '') + (d.config.text > 100 ? ' large' : '')}
      data-library={d.library}
      data-workspace={d.view.workspace}
      data-left={showSidebar}
      data-right={!d.collapsed}
      data-at={d.at}
      data-symbol={d.current?.symbol ?? ''}
    >
      {showSidebar && <Sidebar pinCount={pinCount} />}
      <main ref={center} id="main" className="center">
        {d.compact && <Strip pinCount={pinCount} />}
        <Toolbar />
        {d.windows && (
          <button className="window-status" onClick={() => d.open('windows')}>
            副窗 ·{' '}
            {d.windows === 'follow' ? '跟随主窗' : d.windows === 'symbol' ? '锁定证券' : '锁定时间'}
            {d.view.replay ? ' · 正在回看' : ' · 演示当前'} {d.at}{' '}
            {d.current && '· 报价 ' + d.current.time} <ChevronRight size={14} />
          </button>
        )}
        {d.windows && <DisplayRecovery />}
        {(status === 'offline' || status === 'recovering' || d.feed.error) && (
          <div className="status-strip" role="status">
            <CircleAlert size={15} />
            <span>
              {status === 'recovering' ? '正在重新核对快照' : '后台连接中断'}
              {d.feed.frame ? ' · 最后确认 ' + d.at : ' · 暂无已确认的行情'}
            </span>
            <button className="link" onClick={d.retry}>
              重试
            </button>
            <button className="link" onClick={openSettings}>
              查看连接
            </button>
          </div>
        )}
        {d.failure ? (
          <section className="empty-error">
            <MoonMark size={44} />
            <h1>暂时无法打开自选</h1>
            <p>请检查后台状态，原有记录会保留。</p>
            <div>
              <button className="button" onClick={openSettings}>
                后台设置
              </button>{' '}
              <button className="button primary" onClick={d.retry}>
                重新连接
              </button>
            </div>
          </section>
        ) : loading && !quick ? (
          <div className="busy" role="status">
            正在核对本机资料…
          </div>
        ) : !d.view.symbol ? (
          <EmptyMarket loading={loading} pins={pins} />
        ) : d.view.workspace === 'market' ? (
          <Market />
        ) : (
          <Archive />
        )}
      </main>
      {(!d.collapsed || d.drawer) && (
        <Inspector key={d.collapsed ? 'floating' : 'inline'} pinCount={pinCount} />
      )}
      {d.leftOpen && (
        <div
          className="left-cover"
          onMouseDown={e => {
            if (e.currentTarget === e.target) d.setLeftOpen(false)
          }}
        >
          <Sidebar floating pinCount={pinCount} />
        </div>
      )}
      <Overlays />
      <div className={'toast' + (d.message ? ' shown' : '')} role="status">
        {d.message}
      </div>
    </div>
  )
}

export function App() {
  const desktop = useSession()
  return (
    <DesktopContext.Provider value={desktop}>
      <Shell />
    </DesktopContext.Provider>
  )
}
