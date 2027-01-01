import { connectionMessage } from './connection'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import {
  aShareSymbol,
  indices,
  shanghaiStamp,
  type DailyHistory,
  type DailyReply,
  type IndexCode,
  type Instrument,
  type QuoteIssue,
} from '@stock/contracts'
import { Segmented, Sheet } from '@stock/ui'
import { Graph, closing } from './SessionCompare'
import { historyDates, type Period } from './session'
import './history-sheet.css'

const periods = [
  ['20', '近 20 日'],
  ['60', '近 60 日'],
  ['120', '近 120 日'],
  ['all', '全部'],
] as const
const errors: Partial<Record<QuoteIssue, string>> = {
  symbol: '请检查股票代码或指数。',
  format: '代码、价格精度、顺序或复权口径未通过检查。',
  cancelled: '已取消。',
  limit: '请求过于频繁，请稍后手动重试。',
  empty: '本次没有返回日线。',
  clock: '时钟异常，请检查系统时间。',
  timeout: '连接超时，请稍后手动重试。',
  busy: '上一笔查询仍在结束。',
}

interface Props {
  initial?: string
  series: DailyHistory[]
  save: (data: DailyHistory[]) => void
  cooldown: number
  now: number
  retryAt: (time: number) => void
  close: () => void
}

type ChartProps = { a: DailyHistory; b?: DailyHistory; now: number }
const HistoryCandles = lazy(() => import('./HistoryCandles'))
type Chart = 'close' | 'stock' | 'index'
function Review({ a, b, now }: ChartProps) {
  const [chart, choose] = useState<Chart>('close')
  const options: [Chart, string][] = [['close', '收盘对照']]
  for (const q of b ? [a, b] : [a])
    options.push([q.kind, q.kind === 'index' ? '指数 K 线' : '个股 K 线'])
  const target = a.kind === chart ? a : b?.kind === chart ? b : null
  return (
    <>
      <Segmented
        label="历史图表"
        options={options}
        value={chart}
        onChange={choose}
        className="candles-choice"
      />
      {!target ? (
        <Comparison a={a} b={b} now={now} />
      ) : now < a.checkedAt || (b && now < b.checkedAt) ? (
        <p role="alert">时钟早于上次校验，暂停绘图。</p>
      ) : (
        <Suspense fallback={<p role="status">正在核对历史 K 线…</p>}>
          <HistoryCandles key={target.symbol} q={target} other={target === a ? b : a} />
        </Suspense>
      )}
    </>
  )
}

function Comparison({ a, b, now }: ChartProps) {
  const [range, setRange] = useState<Period>('all')
  const summary = useMemo(() => historyDates(a, b, range), [a, b, range])
  const { days, available, matched, leftOnly, rightOnly, excluded, calendarUnknown, before } = summary
  const pair = !!b
  return (
    <section className="session-compare" aria-label="历史日线对照">
      <div className="session-coverage">
        <b role="status">
          {pair
            ? '共同 ' + available + ' 日 · 仅个股 ' + leftOnly + ' 日 · 仅指数 ' + rightOnly + ' 日'
            : '可核对 ' + available + ' 日'}
        </b>
        {available >= 2 && (
          <Segmented label="历史对照范围" options={periods} value={range} onChange={setRange} />
        )}
      </div>
      {now < a.checkedAt || (b && now < b.checkedAt) ? (
        <p role="alert">时钟早于上次校验，暂停绘图。</p>
      ) : days.length < 2 ? (
        <p>至少需要两条{pair ? '共同' : ''}历史记录。</p>
      ) : (
        <>
          <Graph key={range} a={a} b={b} days={days} />
          <p>
            从 {days[0].date} 各自的收盘起算，至 {days.at(-1)!.date}。选中 {matched} 个
            {pair ? '共同' : ''}日期，跨 {days.length} 个开市日。
            {days.length !== matched && '阴影处有缺行，不补价。'}拖动滑块或用方向键逐日查看。
          </p>
        </>
      )}
      <p>
        只看较早请求日 {before} 之前的历史。当天及之后排除 {excluded} 条，超出已核对日历{' '}
        {calendarUnknown} 条。相同日期不代表同一成交时刻。
      </p>
      <details>
        <summary>核对收盘与单侧缺行</summary>
        {days.length > 0 ? (
          <div className="daily-table" tabIndex={0} role="region" aria-label="对照逐日明细">
            <table>
              <thead>
                <tr>
                  <th>日期</th>
                  <th>{a.symbol}</th>
                  {b && <th>{b.symbol}</th>}
                </tr>
              </thead>
              <tbody>
                {days
                  .slice()
                  .reverse()
                  .map(d => (
                    <tr key={d.date}>
                      <th scope="row">{d.date}</th>
                      <td>{d.left ? closing(a, d.left.close) : '缺行'}</td>
                      {b && <td>{d.right ? closing(b, d.right.close) : '缺行'}</td>}
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>当前区间没有可核对的明细。</p>
        )}
        <p>按上方选中区间列出，首尾共同日期之外的单侧记录不在表内。</p>
      </details>
    </section>
  )
}

function Evidence({
  value,
  waiting,
  remove,
  selected,
}: {
  value: DailyHistory
  waiting: boolean
  remove: () => void
  selected: boolean
}) {
  const recent = value.bars.find(b => b.date < shanghaiStamp(value.requestedAt).slice(0, 10))
  const verified =
    value.identity === 'market-and-code'
      ? '回显含市场和代码'
      : value.identity === 'code-only'
        ? '只回显代码'
        : '按请求关联，未回显代码'
  return (
    <section className="daily-evidence" aria-label={value.symbol + ' 历史记录'}>
      <div>
        <b>
          {value.kind === 'index' ? indices[value.symbol] + ' ' : ''}
          {value.symbol}
        </b>
        <strong>{value.bars.length} 条</strong>
        <button type="button" className="link" disabled={waiting} onClick={remove}>
          移除
        </button>
      </div>
      {!selected && <small className="daily-alert">仍显示上次标的，查询成功才替换。</small>}
      {recent ? (
        <div className="daily-close">
          <span>最近历史日 {recent.date}</span>
          <b>{closing(value, recent.last)}</b>
        </div>
      ) : (
        <small>没有查询日前的记录</small>
      )}
      {(value.stale || value.degraded) && (
        <small className="daily-alert">
          {value.stale ? '旧缓存 ' : ''}
          {value.degraded ? '服务降级' : ''}
        </small>
      )}
      <small>{verified} · 按不复权请求</small>
      <small>本机接收 {shanghaiStamp(value.receivedAt)}（北京）</small>
      <details>
        <summary>原始日线与时间依据</summary>
        <p>
          请求 {shanghaiStamp(value.requestedAt)}
          <br />
          校验 {shanghaiStamp(value.checkedAt)}
        </p>
        <p>
          查询日前的开高低收，{value.kind === 'index' ? '单位为点' : '单位为元'}
          。可能含超出已核对日历的历史，按从近到远的顺序显示。
        </p>
        <div className="daily-table" tabIndex={0} role="region" aria-label={value.symbol + ' 四价'}>
          <table>
            <thead>
              <tr>
                {['日期', '开', '高', '低', '收'].map(v => (
                  <th key={v}>{v}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {value.bars
                .filter(b => b.date < shanghaiStamp(value.requestedAt).slice(0, 10))
                .map(d => (
                  <tr key={d.date}>
                    <th scope="row">{d.date}</th>
                    {[d.open, d.high, d.low, d.last].map((n, i) => (
                      <td key={i}>{n.toFixed(value.kind === 'index' ? 3 : 2)}</td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  )
}

export default function HistorySheet({ initial, series, save, cooldown, now, retryAt, close }: Props) {
  const stock = series.find(v => v.kind === 'stock')
  const index = series.find(v => v.kind === 'index')
  const [text, type] = useState(initial ?? stock?.symbol ?? '')
  const [target, select] = useState<IndexCode>(index?.symbol ?? '000001.SH')
  const symbol = aShareSymbol(text)
  const active = useRef(false)
  const [pending, wait] = useState<Instrument>()
  const [error, warn] = useState('')
  useEffect(
    () => () => {
      if (active.current) {
        active.current = false
        void window.guanchao.cancelQuote().catch(() => {})
      }
    },
    [],
  )
  async function get(request: Instrument) {
    if (active.current || cooldown) return
    active.current = true
    wait(request)
    warn('')
    const result: DailyReply = await window.guanchao
      .historyComparison(request)
      .catch(() => ({ ok: false as const, issue: 'network' as const }))
    if (!active.current) return
    active.current = false
    wait(undefined)
    retryAt(result.retryAt ?? 0)
    const old = request.kind === 'stock' ? stock : index
    const fail = (message: string) =>
      warn(request.symbol + ' · ' + message + (old ? ' 保留 ' + old.symbol + ' 上次结果。' : ''))
    if (!result.ok)
      return fail(
        connectionMessage(result, errors[result.issue] ?? '未能获取历史日线，请稍后手动重试。'),
      )
    const next = result.history
    if (
      next.kind !== request.kind ||
      next.symbol !== request.symbol ||
      next.source !== 'tickflow-free/klines' ||
      next.scope !== 'personal-display' ||
      next.basis !== 'unadjusted-per-request'
    )
      return fail('标的或口径不符。')
    if (series.some(v => next.requestedAt < v.checkedAt)) return fail('本机时钟倒退。')
    if (old && next.symbol === old.symbol) {
      const before = shanghaiStamp(next.requestedAt).slice(0, 10)
      const newest = next.bars.find(row => row.date < before)
      const earlier = old.bars.find(row => row.date < before)
      if (
        (earlier && (!newest || newest.date < earlier.date)) ||
        next.bars[0].date < old.bars[0].date ||
        (!old.stale && !old.degraded && (next.stale || next.degraded))
      )
        return fail('历史日期倒退或质量下降。')
    }
    save([next, ...series.filter(v => v.kind !== request.kind)])
  }
  const waiting = !!pending
  const disabled = waiting || !!cooldown
  const a = stock ?? index
  const b = stock ? index : undefined
  const remove = (kind: Instrument['kind']) => {
    save(series.filter(v => v.kind !== kind))
    warn('')
  }
  return (
    <Sheet title="指数对照" className="history-sheet" onClose={close}>
      <p>
        TickFlow 免费历史日线 · 每次最多 250 条。个股和指数分开查询，点击时只发送对应代码。切换日、周、月
        K 线不再查询。盘中不实时更新。
      </p>
      <div className="daily-grid">
        <div>
          <label htmlFor="daily-stock">沪深个股 · 元 {symbol && ' · ' + symbol}</label>
          <form
            onSubmit={event => {
              event.preventDefault()
              if (symbol) void get({ kind: 'stock', symbol })
            }}
          >
            <input
              data-first
              id="daily-stock"
              type="text"
              autoComplete="off"
              value={text}
              disabled={waiting}
              onChange={event => type(event.target.value)}
              maxLength={20}
              placeholder="如 000001"
            />
            <button type="submit" className="button" disabled={!symbol || disabled}>
              <RefreshCw size={14} aria-hidden />
              查个股
            </button>
          </form>
          {!!text && !symbol && <small className="daily-alert">此处只接收沪深 A 股代码。</small>}
          {stock && (
            <Evidence
              value={stock}
              remove={() => remove('stock')}
              waiting={waiting}
              selected={stock.symbol === symbol}
            />
          )}
        </div>
        <div>
          <label htmlFor="daily-index">对照指数 · 点</label>
          <div className="daily-form">
            <select
              id="daily-index"
              value={target}
              disabled={waiting}
              onChange={e => select(e.target.value as IndexCode)}
            >
              {Object.entries(indices).map(([key, title]) => (
                <option key={key} value={key}>
                  {title} · {key}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="button"
              disabled={disabled}
              onClick={() => get({ kind: 'index', symbol: target })}
            >
              <RefreshCw size={14} aria-hidden />
              查指数
            </button>
          </div>
          {index && (
            <Evidence
              value={index}
              remove={() => remove('index')}
              waiting={waiting}
              selected={index.symbol === target}
            />
          )}
        </div>
      </div>
      {pending && (
        <p role="status">
          正在查询 {pending.symbol}。已有图表为上次结果。{' '}
          <button
            type="button"
            className="link"
            onClick={() => void window.guanchao.cancelQuote().catch(() => {})}
          >
            取消查询
          </button>
        </p>
      )}
      {!!cooldown && <p role="status">{cooldown} 秒后可手动重试</p>}
      {error && <p role="alert">{error}</p>}
      {a ? (
        <Review
          a={a}
          b={b}
          now={now}
          key={a.symbol + a.checkedAt + (b?.symbol ?? '') + (b?.checkedAt ?? '')}
        />
      ) : (
        <div className="daily-empty">
          <b>可先查任意一边，单独看收盘变化</b>
          <p>查齐两边后按共同日期对照。上证指数 000001.SH 与个股 000001.SZ 各自独立。</p>
        </div>
      )}
      <p>
        按不复权请求。分红、除权会影响个股变化。指数点位只作历史参考，不能当作同风险基准或交易结果。关闭行情后清除，不用于模型、通知或撮合。
      </p>
    </Sheet>
  )
}
