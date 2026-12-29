import { useState } from 'react'
import { ChevronLeft, ChevronRight, Moon, Pause, Play } from 'lucide-react'
import { IconButton, Row, Sheet } from '@stock/ui'
import { change, indicatorLabel, percent, price } from '@stock/charts'
import type { Indicator } from '@stock/charts'
import { useDesktop } from '../stores/session'
import { clocks, exampleSymbols, periods, sessions } from '../stores/selection'
import { lots, tone } from '../workspaces/market/Market'

export function ClockSheet() {
  const d = useDesktop()
  const [target, set] = useState(d.at)
  const locked = !!d.windows
  const [error, warn] = useState('')
  const seek = (value: string) => {
    const at = value.length === 5 ? value + ':00' : value
    if (at < sessions.open || at > sessions.close) {
      warn('请选择 09:30:00 到 17:20:00 之间的时刻。')
      return
    }
    d.jump(at, '时间轴')
  }
  return (
    <Sheet title="演示时间" onClose={d.close} description={d.snapshot?.date + ' · 上海时间 · 虚构行情'}>
      <div className="panel">
        <Row name={d.view.replay ? '正在回看' : '当前演示'}>{d.at}</Row>
        <Row name="最后报价">{d.current?.time ?? '尚未选择证券'}</Row>
      </div>
      {d.view.replay && (
        <button className="link" onClick={() => d.open('alerts')}>
          查看测试提醒记录
        </button>
      )}
      {locked ? (
        <p>副窗时间由主窗与锁定方式决定。请在主窗切换时刻，或在多屏设置中调整联动。</p>
      ) : (
        <>
          <div className="group-picker">
            <button className="button" onClick={() => d.setScene(sessions.mid)}>
              盘中 14:32:08
            </button>
            <button className="button" onClick={() => d.setScene(sessions.close)}>
              收盘后 17:20
            </button>
            {!d.windows && !d.view.replay && d.at < sessions.close && (
              <button
                className="button"
                onClick={() => {
                  if (d.feed.playing) d.feed.pause()
                  else d.feed.start()
                  d.clear()
                }}
              >
                {d.feed.playing ? <Pause size={13} /> : <Play size={13} />}
                {d.feed.playing ? '暂停演示' : '播放演示'}
              </button>
            )}
            {d.view.replay && (
              <button className="button primary" onClick={d.present}>
                回到现在
              </button>
            )}
          </div>
          {d.current && (
            <>
              <h3>回到指定时刻</h3>
              <form
                className="group-form"
                onSubmit={e => {
                  e.preventDefault()
                  seek(target)
                }}
              >
                <input
                  data-first
                  aria-label="回看时间"
                  required
                  type="time"
                  step="1"
                  min={sessions.open}
                  max={sessions.close}
                  value={target}
                  onChange={e => {
                    set(e.target.value)
                    warn('')
                  }}
                />
                <button className="button primary" type="submit">
                  <Moon size={13} />
                  开始回看
                </button>
              </form>
              {error && <p className="warning">{error}</p>}
              <p className="muted">回看只显示当时已收到的记录。按 ← → 移动一分钟，按住 Alt 逐秒移动。</p>
              {d.view.symbol === 'DEMO01' && (
                <>
                  <h3>逐秒观察</h3>
                  <div className="group-picker">
                    {clocks.map(at => (
                      <button
                        key={at}
                        className={'button' + (at === d.at ? ' primary' : '')}
                        onClick={() => seek(at)}
                      >
                        {at}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}
    </Sheet>
  )
}

export function CompareSheet() {
  const d = useDesktop()
  const [ids, set] = useState(d.view.compared)
  const options = d.quotes.filter(q => q.symbol !== d.view.symbol)
  return (
    <Sheet
      title="比较分时涨跌"
      onClose={d.close}
      description="最多四只。每只以自己的昨收为零点，使用同一上海时刻和涨跌幅刻度。"
      actions={
        <>
          {d.compare && (
            <button className="link" onClick={() => d.selectComparison([])}>
              退出比较
            </button>
          )}
          <span className="spacer" />
          <button className="button" onClick={d.close}>
            取消
          </button>
          <button
            className="button primary"
            disabled={!ids.length}
            onClick={() => d.selectComparison(ids)}
          >
            比较 {ids.length + 1} 只
          </button>
        </>
      }
    >
      {!d.view.replay && !d.windows && exampleSymbols.includes(d.view.symbol) && (
        <div className="panel">
          <button className="button" onClick={() => d.selectComparison(exampleSymbols, true)}>
            四股演示 · 14:32:00
          </button>
          <p className="muted">
            以澄远动力为主，退出后返回{d.current?.name} {d.at}。
          </p>
        </div>
      )}
      <h3>{d.current?.name} 与</h3>
      {options.map(q => {
        const checked = ids.includes(q.symbol)
        return (
          <label className="check-row" key={q.symbol}>
            <input
              type="checkbox"
              checked={checked}
              disabled={!checked && ids.length >= 3}
              onChange={() => set(checked ? ids.filter(x => x !== q.symbol) : [...ids, q.symbol])}
            />
            <span>{q.name}</span>
            <span className="muted small">{q.symbol}</span>
            <span className="spacer" />
            <span>{price(q.price)}</span>
            <span className={tone(q.price - q.prevClose)}>{percent(change(q.price, q.prevClose))}</span>
          </label>
        )
      })}
    </Sheet>
  )
}

export function Indicators() {
  const d = useDesktop()
  return (
    <Sheet
      title="图表指标"
      onClose={d.close}
      actions={
        <button className="button primary" onClick={d.close}>
          完成
        </button>
      }
    >
      {(Object.keys(indicatorLabel) as Indicator[]).map(id => {
        const selected = d.indicators.includes(id)
        return (
          <label key={id} className="check-row">
            <input
              type="checkbox"
              checked={selected}
              onChange={() =>
                d.setIndicators(
                  selected ? d.indicators.filter(key => key !== id) : [...d.indicators, id],
                )
              }
            />
            <strong>{indicatorLabel[id]}</strong>
            <span className="spacer" />
            <span className="muted small">
              {id === 'average'
                ? '分时成交均价'
                : id === 'volume'
                  ? '副图 · 手'
                  : '最近 ' + id.slice(2) + ' 个周期的收盘均价'}
            </span>
          </label>
        )
      })}
      <h3>计算口径</h3>
      <p className="muted">
        分时图按分钟计算，午休和跨日后重新开始。K 线按所选周期计算，不复权。数据不足时不绘制均线。
      </p>
      {d.compare && <p className="muted">比较时只显示涨跌幅，退出后可见指标。</p>}
    </Sheet>
  )
}

export function DataTable() {
  const d = useDesktop()
  const [page, setPage] = useState(0)
  const [symbol, choose] = useState(d.view.symbol)
  const stock = d.data.find(item => item.quote.symbol === symbol)
  const size = 30
  const rows = stock?.bars ?? []
  const total = Math.max(1, Math.ceil(rows.length / size))
  const current = Math.min(total - 1, page)
  const end = rows.length - current * size
  const period = periods.find(([v]) => v === d.feed.frame?.period)?.[1] ?? '分时'
  return (
    <Sheet
      title={'图表数据 · ' + (stock?.quote.name ?? '') + ' ' + period}
      onClose={d.close}
      className="table-sheet"
      description={'截至 ' + d.at + '，价格单位元，成交量单位手。按从近到远排列。'}
      actions={
        <>
          <span className="muted">共 {rows.length} 条</span>
          <span className="spacer" />
          <IconButton label="更新一页" disabled={!current} onClick={() => setPage(current - 1)}>
            <ChevronLeft size={15} />
          </IconButton>
          <span>
            {current + 1} / {total}
          </span>
          <IconButton
            label="更早一页"
            disabled={current + 1 >= total}
            onClick={() => setPage(current + 1)}
          >
            <ChevronRight size={15} />
          </IconButton>
        </>
      }
    >
      {d.compare && (
        <div className="group-picker">
          {d.data.map(({ quote }) => (
            <button
              key={quote.symbol}
              className={'button' + (quote.symbol === symbol ? ' primary' : '')}
              onClick={() => {
                choose(quote.symbol)
                setPage(0)
              }}
            >
              {quote.name}
            </button>
          ))}
        </div>
      )}
      <table className="bars-table">
        <thead>
          <tr>
            {['起始时间', '开', '高', '低', '收', '量（手）', '状态'].map(key => (
              <th key={key}>{key}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows
            .slice(Math.max(0, end - size), end)
            .reverse()
            .map(row => (
              <tr key={row.time}>
                <th scope="row">{row.time}</th>
                <td>{price(row.open)}</td>
                <td>{price(row.high)}</td>
                <td>{price(row.low)}</td>
                <td>{price(row.close)}</td>
                <td>{lots(row.volume)}</td>
                <td className={!row.complete ? 'warning' : ''}>{row.complete ? '收齐' : '未收齐'}</td>
              </tr>
            ))}
        </tbody>
      </table>
    </Sheet>
  )
}
