import {
  ChartCandlestick,
  ChartNoAxesCombined,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  FlaskConical,
  PanelLeft,
  PanelRight,
  Search,
  SlidersVertical,
} from 'lucide-react'
import { IconButton, Segmented } from '@stock/ui'
import { useDesktop } from '../stores/session'
import { periods } from '../stores/selection'

export function Toolbar() {
  const d = useDesktop()
  const { view, compact, collapsed } = d
  return (
    <header className={'toolbar' + (view.replay ? ' in-replay' : '')}>
      {!compact && d.hideBoth && (
        <IconButton label="展开侧栏" onClick={() => d.setHideBoth(false)}>
          <PanelLeft size={16} />
        </IconButton>
      )}
      {!compact && (
        <div className="tool-group history">
          <IconButton label="后退" disabled={!d.history.length} onClick={d.back}>
            <ChevronLeft size={16} />
          </IconButton>
          <i />
          <IconButton label="前进" disabled={!d.ahead.length} onClick={d.forward}>
            <ChevronRight size={16} />
          </IconButton>
        </div>
      )}
      {view.workspace === 'market' && view.symbol && (
        <Segmented
          label="图表周期"
          options={periods}
          className="periods"
          value={d.feed.frame?.period ?? view.period}
          onChange={period => {
            if (period === '1d' && view.compared.length) d.selectComparison([])
            else d.update({ period, compared: [] })
          }}
        />
      )}
      {view.workspace !== 'market' && (
        <button className="button raised" onClick={() => d.navigate('market')}>
          <ChevronLeft size={14} />
          回看盘
        </button>
      )}
      {view.replay && !d.windows ? (
        <div className="replay-actions">
          <IconButton label="上一时刻" onClick={() => d.step(-1, true)}>
            <ChevronLeft size={15} />
          </IconButton>
          <div className="time-travel">
            <button onClick={() => d.open('clock')} id="replay-clock">
              正在回看 {d.at}
            </button>
            <button className="origin" onClick={d.exitReplay}>
              退出，回{d.origin} <span>Esc</span>
            </button>
          </div>
          <IconButton label="下一时刻" onClick={() => d.step(1, true)}>
            <ChevronRight size={15} />
          </IconButton>
          <button className="button raised" onClick={d.present}>
            回到现在
          </button>
        </div>
      ) : (
        <>
          {view.symbol && view.workspace === 'market' && (
            <div className="tool-group chart-actions">
              <button
                id="compare"
                title="比较 · 空格"
                aria-label="比较"
                onClick={() => d.open('compare')}
              >
                <ChartNoAxesCombined size={14} />
                <span>比较</span>
              </button>
              <i />
              <button title="指标" aria-label="指标" onClick={() => d.open('indicators')}>
                <SlidersVertical size={14} />
                <span>指标</span>
              </button>
            </div>
          )}
          <span className="spacer" />
        </>
      )}
      {!d.windows && !view.replay && (view.symbol || view.workspace !== 'market' || d.failure) && (
        <>
          <button
            type="button"
            className="button raised pilot-entry"
            aria-label="投研演练"
            title="投研演练 · B 队实验与模拟通知"
            onClick={() => d.open('pilot')}
          >
            <FlaskConical size={15} />
            <span>投研演练</span>
          </button>
          <button
            className="button online-entry"
            aria-label="查看真实行情"
            title="沪深真实行情 · 延迟参考 · Ctrl Shift K"
            aria-keyshortcuts="Control+Shift+K"
            onClick={() => d.open('quotes')}
          >
            <ChartCandlestick size={15} />
            <span>真实行情</span>
          </button>
        </>
      )}
      <button
        type="button"
        id="workspace-search"
        aria-label="全局搜索"
        title="搜索股票、结论、设置 · Ctrl K"
        className="search-control"
        onClick={() => d.open('search')}
      >
        <Search size={14} />
        <span>搜股票、结论、设置</span>
        <span>Ctrl K</span>
      </button>
      {collapsed && (
        <IconButton label="打开详情" onClick={() => d.side(view.side)}>
          <PanelRight size={16} />
        </IconButton>
      )}
      <IconButton label="更多操作" className="more-action" onClick={() => d.open('more')}>
        <Ellipsis size={16} />
      </IconButton>
    </header>
  )
}
