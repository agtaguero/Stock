import { lazy, Suspense, useMemo, useRef, useState, type PointerEvent } from 'react'
import { CalendarRange, ChevronLeft, ChevronRight, Mail, Smartphone } from 'lucide-react'
import { Segmented } from '@stock/ui'
import { clock, initial, month, research, source, waits, yuan, type MonthData, type Wait } from './month'
import { count } from './formatting'
import { PrintReview } from './PrintReview'
import './monthly.css'

type Day = MonthData['days'][number]
const Tenure = lazy(() => import('./Tenure'))
const ProjectCost = lazy(() => import('./ProjectCost'))
const Quarter = lazy(() => import('./Quarter'))
const SharedReview = lazy(() => import('./SharedReview'))
const OvernightReview = lazy(() => import('./OvernightReview'))
const ChannelReview = lazy(() => import('./ChannelReview'))
const pages = [
  ['handover', '经理交接'],
  ['project', '项目开销'],
  ['quarter', '季度复盘'],
  ['shared', '多股冻结'],
  ['overnight', '跨日提醒'],
  ['channels', '第二路提醒'],
] as const
const headings = {
  channels: '加一路提醒，成交计划多了几份？',
  overnight: '晚一秒，节后够卖吗？',
  base: '收到提醒后，成交有何变化？',
  handover: '换任后，旧判断归谁？',
  project: '多赚的部分能覆盖开销吗？',
  quarter: '季度复盘',
  shared: '两笔买单，谁先占用资金？',
}

const plots = [500, 300, 100, 0, -100]
const y = (fen: number) => (50000 - (fen - initial)) / 600
const x = (day: number) => ((day - 1) * 100) / 19
function trajectory(days: Day[], which: 'base' | 'current') {
  return days.map(d => x(d.day) + ',' + y(d[which].net)).join(' ')
}

function Balance({ value }: { value: Day }) {
  const { current, base, delta } = value
  return (
    <section className="month-balance" aria-label="选择日的收盘账户" aria-live="polite" aria-atomic>
      <div className="month-date">
        <CalendarRange size={15} aria-hidden />
        {value.date} · 第 {value.day} 日收盘
      </div>
      <span>净资产（元）</span>
      <strong data-testid="month-net">{yuan(current.net)}</strong>
      <div className="month-gap">
        较原账户 <b data-testid="month-gap">{yuan(delta, true)}</b> 元
      </div>
      <dl>
        <div>
          <dt>原账户净资产</dt>
          <dd>{yuan(base.net)}</dd>
        </div>
        <div>
          <dt>现金</dt>
          <dd>{yuan(current.cash)}</dd>
        </div>
        <div>
          <dt>持有 / 可卖（股）</dt>
          <dd>
            {count(current.shares)} / {count(current.sellable)}
          </dd>
        </div>
        <div>
          <dt>持仓市值</dt>
          <dd>{yuan(current.net - current.cash)}</dd>
        </div>
        <div>
          <dt>累计交易费用</dt>
          <dd>{yuan(current.cost)}</dd>
        </div>
      </dl>
    </section>
  )
}

function Curve({
  days,
  wait,
  day,
  select,
}: {
  days: Day[]
  wait: Wait
  day: number
  select: (n: number) => void
}) {
  const row = days[day - 1]!
  const slide = (event: PointerEvent<HTMLDivElement>) => {
    const el = event.currentTarget
    const { left, width } = el.getBoundingClientRect()
    if (width) select(Math.round(Math.max(0, Math.min(1, (event.clientX - left) / width)) * 19) + 1)
  }
  return (
    <div className="month-curve">
      <header>
        <b>累计盈亏（元）</b>
        <div className="month-legend">
          {wait !== '0' && <span>原账户</span>}
          <span>{wait === '0' ? '原账户' : '送达后 ' + wait + ' 分钟'}</span>
        </div>
      </header>
      <div
        className="month-stage"
        aria-hidden="true"
        onPointerDown={e => {
          if (e.button === 0) {
            e.currentTarget.setPointerCapture(e.pointerId)
            slide(e)
          }
        }}
        onPointerMove={e => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) slide(e)
        }}
      >
        {plots.map(v => (
          <span
            className="month-grid"
            key={v}
            data-zero={v === 0}
            style={{ top: y(initial + v * 100) + '%' }}
          >
            <i>{v}</i>
          </span>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" fill="none">
          <polygon
            points={`0,${y(initial)} ${trajectory(days, 'current')} 100,${y(initial)}`}
            fill="var(--focus)"
            fillOpacity="0.075"
          />
          <polyline
            points={trajectory(days, 'current')}
            stroke="var(--focus)"
            strokeWidth="2.8"
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
          />
          {wait !== '0' && (
            <polyline
              points={trajectory(days, 'base')}
              stroke="var(--secondary)"
              strokeWidth="1.8"
              strokeDasharray="5 5"
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
            />
          )}
        </svg>
        <i className="month-guide" style={{ left: x(day) + '%' }} />
        <i className="month-point" style={{ left: x(day) + '%', top: y(row.current.net) + '%' }} />
        {[1, 5, 9, 13, 17, 20].map(k => (
          <span key={k} className="month-tick" style={{ left: x(k) + '%' }}>
            {days[k - 1]!.date.slice(5).replace('-', '/')}
          </span>
        ))}
      </div>
      <div className="month-scrub">
        <button
          type="button"
          className="icon-button"
          aria-label="上一交易日"
          onClick={() => select(day - 1)}
          disabled={day === 1}
        >
          <ChevronLeft size={16} aria-hidden />
        </button>
        <input
          type="range"
          min={1}
          max={20}
          aria-label="选择模拟交易日"
          value={day}
          aria-valuetext={`第 ${day} 日，${row.date}，收盘净资产 ${yuan(row.current.net)} 元`}
          onChange={e => select(e.currentTarget.valueAsNumber)}
        />
        <button
          type="button"
          className="icon-button"
          aria-label="下一交易日"
          onClick={() => select(day + 1)}
          disabled={day === 20}
        >
          <ChevronRight size={16} aria-hidden />
        </button>
      </div>
      <div className="month-jumps">
        {([9, 10, 20] as const).map((n, index) => (
          <button key={n} type="button" aria-pressed={day === n} onClick={() => select(n)}>
            {['第 9 日 · 买入', '第 10 日 · 卖出', '期末'][index]}
          </button>
        ))}
      </div>
    </div>
  )
}

function result(order: MonthData['buy']) {
  if (order.status === 'no_position') return '未持有股票，无法卖出'
  if (order.status === 'expired') return '等待结束时委托已过期'
  if (order.status === 'unfilled') return '错过当日唯一可成交记录'
  return `成交 ${count(order.filled)} 股 × ${yuan(order.price!)} 元`
}

function Order({ order, wait }: { order: MonthData['buy']; wait: Wait }) {
  const original = wait === '0'
  const { day, sources } = order
  const seconds = Math.abs(order.start - order.print)
  const offset = !seconds
    ? '同一秒'
    : (order.start < order.print ? '早 ' : '晚 ') +
      (seconds >= 60 ? Math.floor(seconds / 60) + ' 分 ' : '') +
      (seconds % 60) +
      ' 秒'
  const first = sources.map(s => (s.channel === 'phone' ? '手机' : '邮件')).join('、')
  return (
    <section className="month-order" aria-label={day === 9 ? '模拟买入' : '模拟卖出'}>
      <header>
        <h4>
          第 {day} 日 · {day === 9 ? '买入' : '卖出'}计划
        </h4>
        <span>
          {order.version}　{order.date}　1,000 股
        </span>
      </header>
      <div className="month-receipts">
        {(['phone', 'email'] as const).map(channel => {
          const phone = channel === 'phone'
          const Icon = phone ? Smartphone : Mail
          const found = order.attempts.filter(item => item.channel === channel)
          const last = found.at(-1)!
          return (
            <span key={channel}>
              <Icon size={14} aria-hidden />
              {phone ? '手机' : '邮件'}{' '}
              {last.at == null ? '待核' : (found.length > 1 ? '重试后 ' : '') + clock(last.at)}
            </span>
          )
        })}
      </div>
      <div className="month-flow">
        <div>
          <span>
            {original ? (
              '原委托生效'
            ) : sources.some(s => s.known > s.waited) ? (
              <>{first}获证后就绪</>
            ) : (
              <>
                {first}送达 <span className="month-duration">+ {wait} 分钟</span>
              </>
            )}
          </span>
          <b>{clock(order.start)}</b>
        </div>
        <span className="month-offset">{offset}</span>
        <div>
          <span>唯一可成交时点</span>
          <b>{clock(order.print)}</b>
        </div>
      </div>
      <strong>{result(order)}</strong>
      <div className="month-explanation">
        {order.filled > 0 ? `费用 ${yuan(order.cost)} 元。` : ''}
        {order.frozen > 0
          ? `余下 ${count(order.frozen)} 股冻结至 ${clock(order.until)} 撤单解冻。`
          : order.cancelled > 0
            ? `${clock(order.until)} 撤回 ${count(order.cancelled)} 股。`
            : order.status === 'no_position'
              ? '前一日未买入，不补做成交。'
              : order.status === 'expired'
                ? `有效期截止 ${clock(order.until)}。`
                : '当日买入的股票下个交易日才可卖出。'}
      </div>
    </section>
  )
}

function Ledger({ days, day, go }: { days: Day[]; day: number; go: (day: number) => void }) {
  return (
    <details className="month-ledger">
      <summary>查看 20 个交易日的账本（元）</summary>
      <div tabIndex={0} role="region" aria-label="逐日收盘余额">
        <table aria-label="模拟月度账本">
          <thead>
            <tr>
              {['日期', '持有股数', '估值单价', '现金', '累计费用', '净资产', '较原账户'].map(n => (
                <th key={n} scope="col">
                  {n}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map(row => (
              <tr key={row.day} data-selected={day === row.day}>
                <th scope="row">
                  <button type="button" className="link" onClick={() => go(row.day)}>
                    {row.date}
                  </button>
                </th>
                <td>{count(row.current.shares)}</td>
                <td>{row.price == null ? '—' : yuan(row.price)}</td>
                <td>{yuan(row.current.cash)}</td>
                <td>{yuan(row.current.cost)}</td>
                <td>{yuan(row.current.net)}</td>
                <td>{yuan(row.delta, true)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}

export default function Monthly({ readOnly = false }: { readOnly?: boolean }) {
  const [wait, setWait] = useState<Wait>('1')
  const [page, show] = useState<keyof typeof headings>('base')
  const [day, select] = useState(20)
  const top = useRef<HTMLDivElement>(null)
  const data = useMemo(() => month(wait), [wait])
  const { buy, sell, days } = data
  const last = days.at(-1)!
  const go = (n: number) => {
    select(n)
    top.current?.querySelector('input')?.focus({ preventScroll: true })
    top.current?.scrollIntoView({ block: 'start' })
  }
  return (
    <section className="month-view" aria-label="提醒与账户月报">
      <header className="month-header">
        <div>
          <h3>{headings[page]}</h3>
          <p>
            {page === 'channels' ? (
              '按计划复盘 · 两本连续账与单日对照'
            ) : page === 'overnight' ? (
              '12 月 31 日至 1 月 4 日 · 虚构演练 · 不外发、不下单'
            ) : page === 'shared' ? (
              '2026 年 12 月 31 日 · 虚构演练 · 不下单'
            ) : page === 'quarter' ? (
              '按日结算 · 团队、延迟与基准'
            ) : page === 'project' ? (
              '同风险基准 · 无外部资金流'
            ) : (
              <>
                2027 年 1 月 · 虚构本金 {yuan(initial)} 元{' '}
                <span className="month-source">{source} 独立练习</span>
              </>
            )}
            {pages.map(([key, label]) =>
              page === 'base' || page === key ? (
                <button
                  key={key}
                  type="button"
                  className="link month-switch"
                  onClick={() => show(page === key ? 'base' : key)}
                >
                  {page === key ? '返回送达对照' : label}
                </button>
              ) : null,
            )}
          </p>
        </div>
        {page === 'base' && (
          <Segmented label="确认送达后的等待" value={wait} onChange={setWait} options={waits} />
        )}
      </header>
      {page === 'channels' ? (
        <Suspense fallback={<p role="status">正在载入两路对照…</p>}>
          <ChannelReview readOnly={readOnly} />
        </Suspense>
      ) : page === 'overnight' ? (
        <Suspense fallback={<p role="status">正在复算跨日提醒…</p>}>
          <OvernightReview />
        </Suspense>
      ) : page === 'shared' ? (
        <Suspense fallback={<p role="status">正在复算多股冻结…</p>}>
          <SharedReview />
        </Suspense>
      ) : page === 'quarter' ? (
        <Suspense fallback={<p role="status">正在读取季度练习…</p>}>
          <Quarter readOnly={readOnly} />
        </Suspense>
      ) : page === 'project' ? (
        <Suspense fallback={<p role="status">正在读取项目算例…</p>}>
          <ProjectCost readOnly={readOnly} />
        </Suspense>
      ) : page === 'handover' ? (
        <Suspense fallback={<p role="status">正在读取任期记录…</p>}>
          <Tenure />
        </Suspense>
      ) : (
        <>
          <div ref={top} className="month-dashboard">
            <Curve days={days} day={day} select={select} wait={wait} />
            <Balance value={days[day - 1]!} />
          </div>
          <div className="month-outcome" role="status">
            <b>期末差额 {yuan(last.delta, true)} 元</b>
            <span>
              {wait === '0'
                ? '原账户按模拟委托生效时刻参与。卖出只成交 400 股，余下 600 股撤单。'
                : wait === '1'
                  ? '买入比成交时点早 5 秒，卖出晚了 25 秒。期末多持有 400 股，少付 7.14 元费用。'
                  : '第 9 日未买入，第 10 日没有持仓可卖。账户保留全部现金。'}
            </span>
          </div>
          <div className="month-orders">
            <Order order={buy} wait={wait} />
            <Order order={sell} wait={wait} />
          </div>
          <p className="month-foot">
            两次委托独立计时，均为上海时间，09:55 截止。原账户自 09:30
            起算。其他账户需要同一路提醒既有送达证明，又等够所选时间。两路都符合时取较早者。
          </p>
          <PrintReview />
          <Ledger days={days} day={day} go={go} />
          <details className="month-method">
            <summary>研究记录与这两笔模拟委托有何关系？</summary>
            <p>
              B 队的 B-SIX 未达合成基准，产生 {research.orders} 笔委托。图中买卖来自独立的 {source}{' '}
              规则练习，与通知演练中的 1,400 股样例分开。
            </p>
            <p>
              研究月历共 {research.sessions} 日、{research.steps} 步。应交{' '}
              {research.sealed + research.absent} 份意见，封存 {research.sealed} 份，剔除人工转述后{' '}
              {research.strict} 份。额度暂停 {research.quotaPaused} 份，待核 {research.pending}{' '}
              份。固定回放不计入真实观察期。
            </p>
            <p>
              净资产等于现金加持股市值。交易费用已从现金扣减，期末差额还受估值影响。单一虚构月份不能用来估计真实跟随收益。
            </p>
          </details>
        </>
      )}
    </section>
  )
}
