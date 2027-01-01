import { snapshotUpdate } from './snapshotReview'
import type { StockSnapshot } from '@stock/contracts'
import { connectionMessage } from './connection'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  ChartCandlestick,
  ChartNoAxesCombined,
  CircleAlert,
  FileChartColumn,
  ListChecks,
  RefreshCw,
  Search,
  Star,
  TableProperties,
  X,
} from 'lucide-react'
import {
  shanghaiStamp,
  type AdjustedHistory,
  type MarketBreadth,
  type ReferenceHistory,
  type OnlineQuote,
  type QuoteIssue,
  type QuoteReply,
  type QuoteGroup,
  type DailyHistory,
  type DayFile,
} from '@stock/contracts'
import { IconButton, Segmented, Sheet } from '@stock/ui'
import { DayChart, DayTable, count, money, rate } from './DayChart'
import { BasisCheck, type BasisProps, type ReferenceProps } from './BasisCheck'
import { Breadth } from './Breadth'
import { sessionHint } from './calendar'
import { dayChange } from './priceChange'
import { LocalQuoteCheck } from './FileEvidence'
import { examples, loadPins, lookup, maxPins, savePins } from './symbols'
import { move } from './group'
import type { CheckedReferences, ReferenceOptions } from './DayReference'
import type { MinuteOptions, MinuteState } from './MinuteArchive'
import type { Directories } from './directory'
import './quotes.css'

const SnapshotPanel = lazy(() => import('./StockSnapshot'))
const MinutePanel = lazy(() => import('./MinuteArchive'))
const DayReference = lazy(() => import('./DayReference'))
const LocalCompare = lazy(() => import('./LocalCompare'))
const SessionCompare = lazy(() => import('./SessionCompare'))
const NameDirectory = lazy(() => import('./NameDirectory'))
const QuoteBasket = lazy(() => import('./QuoteBasket'))
const HistorySheet = lazy(() => import('./HistorySheet'))
const LongSheet = lazy(() => import('./LongSheet'))
const FiveSheet = lazy(() => import('./FiveSheet'))
const MarketTable = lazy(() => import('./MarketTable'))
const ClosingSheet = lazy(() => import('./ClosingSheet'))

const messages: Record<QuoteIssue, string> = {
  symbol:
    '请填写沪深 A 股的 6 位代码，如 600000 或 000001.SZ。此处暂不支持指数、基金和北交所。查指数日线请打开「指数对照」。',
  clock: '本机时间异常，无法确认接收顺序。请核对系统时间后重试。',
  busy: '上一笔查询还在结束，请稍后重试。',
  limit: '查询过于频繁，请稍后再试。',
  timeout: '行情源响应超时，请检查网络后重试。',
  network: '无法连接行情源，请检查网络、系统时间和代理设置。',
  cancelled: '已取消查询。',
  upstream: '已连上行情源，但这次取数失败。请核对代码，稍后手动重试。',
  unavailable: '行情服务没有返回可用数据。请稍后再试。',
  empty: '这个代码没有行情记录，请核对代码或稍后再试。',
  format: '返回的代码、日期、价格或格式未通过检查，已停止更新。',
}

function stamp(ms: number) {
  return shanghaiStamp(ms) + '.' + String(ms % 1000).padStart(3, '0')
}

function Evidence({ quote, hint }: { quote: OnlineQuote; hint: ReturnType<typeof sessionHint> }) {
  const { evidence, bars, receivedAt } = quote
  const previous = bars[1]
  const association = {
    'market-and-code': '响应已核对市场和代码',
    'code-only': '响应只回显代码',
    'request-only': '响应未回显代码，按本次请求关联',
  }[evidence.identity]
  return (
    <details className="online-evidence">
      <summary>
        行情依据 <span>不复权 · 昨收基准与交易状态待核</span>
      </summary>
      <dl>
        {[
          [
            '行情来源',
            'A股数据 API · /v1/quote' +
              (evidence.groupSize ? ' · 合查 ' + evidence.groupSize + ' 只' : ''),
          ],
          ['标的核对', association],
          ['上条收盘', previous ? money(previous.last) + ' 元 · ' + previous.date : '无上条记录'],
          ['昨收基准', '数据源未提供，除权除息日可能与上条收盘不同'],
          ['复权口径', '服务方文档标注原始价，未独立核验公司行为'],
          ['个股状态', '未知，不能从成交量或缺行推断停复牌'],
          ['交易与发布时刻', '仅有行情日，无法计算成交到达延迟'],
          ['行情日前一交易日', evidence.previousSession ?? '超出已核对的日历范围'],
          ['今日安排', hint.today],
          ['下一计划开市日', hint.next],
          ['本机发起查询', stamp(evidence.requestedAt)],
          ['本机接收完毕', stamp(receivedAt)],
          ['本机校验完毕', stamp(evidence.checkedAt)],
          ['允许用途', '仅供个人查阅，不进入提醒、模型或模拟撮合'],
        ].map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p className="online-note">时刻均为北京时间。若有缓存，缓存时长从服务方取数完成时算起。</p>
    </details>
  )
}

function Details({
  quote,
  now,
  basis,
  reference,
  checks,
  minute,
  replies,
  findAnother,
}: {
  quote: OnlineQuote
  now: number
  basis: BasisProps
  reference: ReferenceProps
  checks: ReferenceOptions
  minute: MinuteOptions
  replies: OnlineQuote[]
  findAnother: () => void
}) {
  const [mode, setMode] = useState<
    'chart' | 'rows' | 'basis' | 'local' | 'session' | 'reference' | 'prior' | 'minutes'
  >('chart')
  const { symbol, bars, receivedAt, stale, cacheSeconds, degraded, evidence } = quote
  const [bar, previous] = bars
  const consecutive = previous && previous.date === evidence.previousSession
  const delta = move(quote)
  const sign = delta !== null && delta > 0 ? '+' : ''
  const hint = sessionHint(bar.date, evidence.checkedAt, now)
  return (
    <section className="online-result" aria-label={symbol + ' 查询结果'}>
      {(!hint.isToday ||
        stale ||
        degraded ||
        evidence.missingSessions !== 0 ||
        now < evidence.checkedAt ||
        now - receivedAt >= 300000) && (
        <div className="online-notice" role="status">
          <CircleAlert size={15} />
          <div>
            {hint.notice && <span>{hint.notice} </span>}
            {stale && (
              <span>
                行情源返回旧缓存。
                {cacheSeconds !== null &&
                  '缓存已存 ' + count(cacheSeconds) + ' 秒，实际行情可能更早。'}{' '}
              </span>
            )}
            {degraded && <span>行情源已降级，数据可能滞后。 </span>}
            {evidence.missingSessions === null ? (
              <span>部分日期超出已核对的交易日历，无法核实缺口。 </span>
            ) : (
              evidence.missingSessions > 0 && (
                <span>首尾记录间有 {count(evidence.missingSessions)} 个交易日未返回，原因待核。 </span>
              )
            )}
            {now < evidence.checkedAt && <span>本机时间早于记录的校验时间，请核对时钟。 </span>}
            {now - receivedAt >= 300000 && <span>接收已超过 5 分钟，请手动刷新。</span>}
          </div>
        </div>
      )}
      <div className="online-overview">
        <div className="online-price">
          <div className="online-identity">
            <strong>{examples[symbol] ?? (symbol.endsWith('.SH') ? '沪市 A 股' : '深市 A 股')}</strong>
            <span>{symbol}</span>
          </div>
          <div className={delta === null || !delta ? '' : delta > 0 ? 'up' : 'down'}>
            <strong data-testid="online-price">{money(bar.last)}</strong>
            <small> 元</small>
            {delta !== null && (
              <span className="online-delta">
                {sign}
                {money(delta)}　{dayChange(bar.last, previous.last)}
              </span>
            )}
          </div>
          <small>
            {hint.isToday ? '今日返回价' : '该日返回价'}
            {consecutive
              ? ' · 较 ' + previous.date + ' 收盘'
              : previous
                ? ' · 记录连续性待核，未比较'
                : ' · 无上一条记录'}
          </small>
        </div>
        <dl className="online-metrics">
          {[
            ['开盘', money(bar.open)],
            ['最高', money(bar.high)],
            ['最低', money(bar.low)],
            ['成交量（手）', count(bar.lots)],
            ['成交额（元）', count(bar.amount)],
            ['换手率', rate(bar.turnover)],
          ].map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="online-stamp">
        <strong>行情日 {bar.date}</strong>
        <span>本机接收 {shanghaiStamp(receivedAt)}（北京时间）</span>
        <span>未提供盘中时刻</span>
      </div>
      <Evidence quote={quote} hint={hint} />
      <div className="online-chart-head">
        <strong>最近 {bars.length} 条日线</strong>
        <span className="spacer" />
        <Segmented
          label="查看行情"
          value={mode}
          onChange={setMode}
          options={[
            ['chart', '日 K'],
            ['minutes', '盘后分时'],
            ['rows', '明细'],
            ['basis', '复权核对'],
            ['local', '本机对照'],
            ['session', '同日对比'],
            ['reference', '日线互核'],
            ['prior', '昨收核对'],
          ]}
        />
      </div>
      {mode === 'minutes' ? (
        <Suspense fallback={<p role="status">正在准备盘后分时…</p>}>
          <MinutePanel quote={quote} options={minute} now={now} />
        </Suspense>
      ) : mode === 'prior' ? (
        <Suspense fallback={<p role="status">正在准备昨收核对…</p>}>
          <DayReference quote={quote} options={checks} />
        </Suspense>
      ) : mode === 'session' ? (
        <Suspense fallback={<p role="status">正在对齐历史交易日…</p>}>
          <SessionCompare
            key={receivedAt}
            quote={quote}
            replies={replies}
            now={now}
            findAnother={findAnother}
          />
        </Suspense>
      ) : mode === 'local' ? (
        <Suspense fallback={<p role="status">正在准备本机对照…</p>}>
          <LocalCompare key={receivedAt} quote={quote} history={basis.history} />
        </Suspense>
      ) : mode === 'basis' || mode === 'reference' ? (
        <BasisCheck
          key={mode + receivedAt}
          quote={quote}
          now={now}
          options={mode === 'basis' ? basis : reference}
        />
      ) : mode === 'chart' ? (
        <DayChart key={receivedAt} bars={bars} />
      ) : (
        <DayTable bars={bars} />
      )}
      {(mode === 'chart' || mode === 'rows') && (
        <p className="online-note">
          {mode === 'chart' ? '移动指针或用左右键逐日查看。' : '— 表示未提供有效值。'}
          盘中末条可能未收盘。只与前一交易日的收盘记录比较，除权除息时可能与交易所涨跌幅不同。
        </p>
      )}
    </section>
  )
}

export function QuoteSheet({ initial = '', close }: { initial?: string; close: () => void }) {
  const [input, setInput] = useState(initial)
  const symbol = lookup(input)
  const [pins, setPins] = useState(loadPins)
  const [names, showNames] = useState(false)
  const [basket, showBasket] = useState(false)
  const [group, setGroup] = useState<QuoteGroup>()
  const [historical, showHistory] = useState(false)
  const [long, showLong] = useState(false)
  const [minutes, showMinutes] = useState(false)
  const [marketTable, showMarketTable] = useState(false)
  const [closing, showClosing] = useState(false)
  const [series, setSeries] = useState<DailyHistory[]>([])
  const [directories, updateDirectories] = useState<Directories>({})
  const listed =
    symbol && directories[symbol.endsWith('.SH') ? 'SH' : 'SZ']?.entries.find(e => e.symbol === symbol)
  const [pinError, setPinError] = useState('')
  const [replies, setReplies] = useState<OnlineQuote[]>([])
  const [adjusted, setAdjusted] = useState<AdjustedHistory>()
  const [reference, setReference] = useState<ReferenceHistory>()
  const [referenceError, setReferenceError] = useState('')
  const [basisError, setBasisError] = useState('')
  const [checking, setChecking] = useState<
    'basis' | 'reference' | DayFile | 'minutes' | 'snapshot' | null
  >(null)
  const [snapshot, setSnapshot] = useState<StockSnapshot>()
  const [snapshotError, setSnapshotError] = useState('')
  const [archive, setArchive] = useState<MinuteState>({})
  const [days, setDays] = useState<CheckedReferences>({})
  const [breadth, setBreadth] = useState<MarketBreadth>()
  const [breadthError, setBreadthError] = useState('')
  const [breadthVisible, setBreadthVisible] = useState(false)
  const [fetchingBreadth, setFetchingBreadth] = useState(false)
  const marketButton = useRef<HTMLButtonElement>(null)
  const quote = replies.find(q => q.symbol === symbol)
  const [waiting, setWaiting] = useState(false)
  const [error, setError] = useState('')
  const [retryAt, setRetryAt] = useState(0)
  const [now, setNow] = useState(Date.now)
  const active = useRef(false)
  const codeField = useRef<HTMLInputElement>(null)
  const retry = Boolean(error && symbol && !quote)
  const action = quote ? '刷新行情' : retry ? '重新查询' : '查询行情'
  const cooldown = Math.max(0, Math.ceil((retryAt - now) / 1000))
  useEffect(() => {
    if (!cooldown && !quote && !snapshot && !basket && !historical && !long && !closing && !marketTable)
      return
    const id = window.setInterval(() => setNow(Date.now()), cooldown ? 1000 : 15000)
    return () => window.clearInterval(id)
  }, [!!cooldown, !!quote, !!snapshot, basket, historical, long, closing, marketTable])
  useEffect(
    () => () => {
      if (active.current) {
        active.current = false
        void window.guanchao.cancelQuote().catch(() => {})
      }
    },
    [],
  )
  function clearSnapshot() {
    setSnapshot(undefined)
    setSnapshotError('')
  }
  function choose(code: string) {
    clearSnapshot()
    setDays({})
    setArchive({})
    setReference(undefined)
    setReferenceError('')
    setAdjusted(undefined)
    setBasisError('')
    setInput(code)
    setError('')
    setPinError('')
    setNow(Date.now())
  }
  function pin(code: string) {
    const next = pins.includes(code) ? pins.filter(item => item !== code) : [...pins, code]
    if (next.length > maxPins) return setPinError('最多收藏 ' + maxPins + ' 只，请先移除一只。')
    if (!savePins(next)) return setPinError('无法在本机保存代码，请检查磁盘空间。')
    setPins(next)
    setPinError('')
  }
  function acceptGroup(next: QuoteGroup) {
    setGroup(next)
    const selected = new Set(next.rows.map(row => row.symbol))
    const fresh = next.rows.flatMap(row => (row.quote ? [row.quote] : []))
    // Keep the current detail if it wasn't requested. Drop old prices
    // for requested symbols without rows, including the recent shortcuts.
    setReplies(old => {
      const others = old.filter(q => !selected.has(q.symbol))
      return [
        ...fresh,
        ...others.filter(q => q.symbol === symbol),
        ...others.filter(q => q.symbol !== symbol),
      ].slice(0, maxPins)
    })
    if (symbol && selected.has(symbol)) choose(symbol)
  }
  async function query() {
    if (active.current || cooldown) return
    if (!symbol) {
      setError(messages.symbol)
      codeField.current?.focus()
      return
    }
    active.current = true
    setWaiting(true)
    setError('')
    setReferenceError('')
    setBasisError('')
    setInput(symbol)
    const result: QuoteReply = await window.guanchao
      .onlineQuote(symbol)
      .catch(() => ({ ok: false as const, issue: 'network' as const }))
    if (!active.current) return
    active.current = false
    setWaiting(false)
    setNow(Date.now())
    setRetryAt(result.retryAt ?? 0)
    if (!result.ok) return setError(connectionMessage(result, messages[result.issue]))
    if (quote && result.quote.receivedAt < quote.evidence.checkedAt) return setError(messages.clock)
    if (result.quote.symbol !== symbol || (quote && result.quote.bars[0].date < quote.bars[0].date))
      return setError('行情代码不符或日期早于上次记录，未更新。')
    setAdjusted(undefined)
    setReference(undefined)
    setDays({})
    setArchive({})
    setReplies(old => [result.quote, ...old.filter(q => q.symbol !== symbol)].slice(0, maxPins))
  }
  async function checkBasis(mode: 'basis' | 'reference') {
    if (!quote || !symbol || active.current || cooldown) return
    const external = mode === 'reference'
    const previous = external ? reference : adjusted
    const warn = external ? setReferenceError : setBasisError
    active.current = true
    setWaiting(true)
    setChecking(mode)
    warn('')
    const reply = await (
      external ? window.guanchao.referenceHistory(symbol) : window.guanchao.adjustedHistory(symbol)
    ).catch(() => ({ ok: false as const, issue: 'network' as const, retryAt: undefined }))
    if (!active.current) return
    active.current = false
    setWaiting(false)
    setChecking(null)
    setNow(Date.now())
    setRetryAt(reply.retryAt ?? 0)
    if (!reply.ok)
      return warn(connectionMessage(reply, (external ? 'TickFlow · ' : '') + messages[reply.issue]))
    const value = reply.history
    if (value.requestedAt < (previous?.checkedAt ?? quote.evidence.checkedAt))
      return warn(messages.clock)
    if (value.symbol !== symbol || (previous && value.bars[0].date < previous.bars[0].date))
      return warn((external ? 'TickFlow ' : '前复权') + '代码不符或日期倒退，未更新。')
    if (external && value.source === 'tickflow-free/klines') setReference(value)
    else if (!external && value.source === 'ashareapi/kline') setAdjusted(value)
    else warn('来源与本次查询不符，未更新。')
  }
  async function querySnapshot() {
    if (!symbol || active.current || cooldown) return
    active.current = true
    setChecking('snapshot')
    setWaiting(true)
    setSnapshotError('')
    const result = await window.guanchao
      .stockSnapshot(symbol)
      .catch(() => ({ ok: false as const, issue: 'network' as const, retryAt: undefined }))
    if (!active.current) return
    active.current = false
    setChecking(null)
    setWaiting(false)
    setNow(Date.now())
    setRetryAt(result.retryAt ?? 0)
    if (!result.ok) {
      const hint = result.issue === 'empty' ? '来源没有提供这只股票的快照。' : messages[result.issue]
      return setSnapshotError(connectionMessage(result, '赢麻了开放平台 · ' + hint))
    }
    const problem = snapshotUpdate(result.snapshot, symbol, snapshot)
    if (problem) return setSnapshotError(problem)
    setSnapshot(result.snapshot)
  }
  async function checkMinute(date: string) {
    if (!quote || !symbol || active.current || cooldown || !quote.bars.some(b => b.date === date)) return
    active.current = true
    setWaiting(true)
    setChecking('minutes')
    setArchive({ date })
    const result = await window.guanchao
      .minuteArchive({ date, symbol })
      .catch(() => ({ ok: false as const, issue: 'network' as const, retryAt: undefined }))
    if (!active.current) return
    active.current = false
    setWaiting(false)
    setChecking(null)
    setNow(Date.now())
    setRetryAt(result.retryAt ?? 0)
    const warn = (error: string) => setArchive({ date, error })
    if (!result.ok) {
      const hint =
        result.issue === 'empty'
          ? '所选交易日没有分钟文件。缺少数据不能判断是否停牌。'
          : result.issue === 'symbol'
            ? '代码或盘后日期不符合查询范围。'
            : result.issue === 'format'
              ? '分钟文件或交易日核对未通过，未载入。'
              : messages[result.issue]
      return warn(connectionMessage(result, '赢麻了开放平台 · ' + hint))
    }
    const a = result.archive
    if (
      a.requestedAt < quote.evidence.checkedAt ||
      a.checkedAt < a.receivedAt ||
      a.receivedAt < a.requestedAt
    )
      return warn(messages.clock)
    if (a.source !== 'wmshare/min_bars' || a.symbol !== symbol || a.date !== date || !a.bars.length)
      return warn('分时与所选股票或日期不符，未载入。')
    setArchive({ date, archive: a })
  }
  async function checkDay(file: DayFile) {
    if (!quote || !symbol || active.current || cooldown || (file === 'factor' && !days.raw)) return
    active.current = true
    setWaiting(true)
    setChecking(file)
    setDays(old => ({ ...old, error: undefined }))
    const result = await window.guanchao
      .dayReference({ file, symbol })
      .catch(() => ({ ok: false as const, issue: 'network' as const, retryAt: undefined }))
    if (!active.current) return
    active.current = false
    setWaiting(false)
    setChecking(null)
    setNow(Date.now())
    setRetryAt(result.retryAt ?? 0)
    const warn = (error: string) => setDays(old => ({ ...old, error }))
    if (!result.ok) return warn(connectionMessage(result, '发财树 · ' + messages[result.issue]))
    const h = result.history
    const previous = file === 'origin' ? days.raw : days.factors
    const last = days.factors ?? days.raw
    if (
      h.requestedAt < (last?.checkedAt ?? quote.evidence.checkedAt) ||
      h.checkedAt < h.receivedAt ||
      h.receivedAt < h.requestedAt
    )
      return warn(messages.clock)
    if (
      h.source !== 'moneytree' ||
      h.file !== file ||
      h.symbol !== symbol ||
      !h.days.length ||
      (previous && h.days[0].date < previous.days[0].date)
    )
      return warn('来源、口径或代码不符，或历史日期倒退，未更新。')
    if (h.file === 'origin') setDays({ raw: h })
    else setDays({ raw: days.raw, factors: h })
  }
  async function queryBreadth() {
    if (active.current || cooldown) return
    active.current = true
    setWaiting(true)
    setFetchingBreadth(true)
    setBreadthVisible(true)
    setBreadthError('')
    const reply = await window.guanchao.marketBreadth().catch(() => ({
      ok: false as const,
      issue: 'network' as const,
      retryAt: undefined,
    }))
    if (!active.current) return
    active.current = false
    setWaiting(false)
    setFetchingBreadth(false)
    setNow(Date.now())
    setRetryAt(reply.retryAt ?? 0)
    if (!reply.ok) {
      const issue = reply.issue
      return setBreadthError(
        issue === 'format'
          ? '市场分布格式未通过检查，已停止更新。'
          : issue === 'empty' || issue === 'upstream'
            ? '暂无可核对的市场分布，请稍后再试。'
            : connectionMessage(reply, messages[issue]),
      )
    }
    if (breadth && reply.market.requestedAt < breadth.checkedAt) return setBreadthError(messages.clock)
    setBreadth(reply.market)
  }
  return (
    <Sheet
      title={quote ? '沪深真实行情 · ' + quote.symbol : '沪深真实行情'}
      className="online-sheet"
      onClose={close}
    >
      <div className="online-source">
        <span className="online-badge">延迟参考</span>
        <span>A股数据 API · ashareapi.com</span>
        <span>免费档约 5 分钟更新 · 不自动刷新</span>
        <button
          type="button"
          className="breadth-entry"
          ref={marketButton}
          aria-expanded={breadthVisible}
          disabled={waiting || (!breadth && !breadthError && cooldown > 0)}
          onClick={() => {
            if (breadth || breadthError) setBreadthVisible(v => !v)
            else void queryBreadth()
          }}
        >
          <ChartNoAxesCombined size={15} aria-hidden />
          {breadthVisible ? '收起市场涨跌' : breadth || breadthError ? '展开市场涨跌' : '查询市场涨跌'}
        </button>
        <button
          className="button directory-entry"
          type="button"
          aria-haspopup="dialog"
          disabled={waiting}
          onClick={() => {
            setNow(Date.now())
            showClosing(true)
          }}
        >
          <ChartNoAxesCombined size={15} aria-hidden /> 收盘概览
        </button>
        <button
          className="button directory-entry"
          type="button"
          aria-haspopup="dialog"
          disabled={waiting}
          onClick={() => {
            setNow(Date.now())
            showMarketTable(true)
          }}
        >
          <TableProperties size={15} aria-hidden /> 沪深收盘表
        </button>
        <button
          className="button directory-entry"
          type="button"
          aria-haspopup="dialog"
          disabled={waiting}
          onClick={() => showNames(true)}
        >
          <Search size={14} aria-hidden />
          按名称找代码
        </button>
        <button
          type="button"
          className="button directory-entry"
          aria-haspopup="dialog"
          disabled={waiting}
          onClick={() => {
            setNow(Date.now())
            showBasket(true)
          }}
        >
          <ListChecks size={15} aria-hidden /> 多股查询
        </button>
        <button
          type="button"
          className="button directory-entry"
          aria-haspopup="dialog"
          disabled={waiting}
          onClick={() => {
            setNow(Date.now())
            showHistory(true)
          }}
        >
          <ChartCandlestick size={15} aria-hidden /> 指数对照
        </button>
        <button
          type="button"
          className="button directory-entry"
          aria-haspopup="dialog"
          disabled={waiting}
          onClick={() => {
            setNow(Date.now())
            showLong(true)
          }}
        >
          <ChartNoAxesCombined size={15} aria-hidden /> 千日行情
        </button>
        <button
          type="button"
          className="button directory-entry"
          aria-haspopup="dialog"
          disabled={waiting}
          onClick={() => showMinutes(true)}
        >
          <FileChartColumn size={15} aria-hidden /> 本机五分钟线
        </button>
      </div>
      {marketTable && (
        <Suspense
          fallback={
            <Sheet title="沪深收盘表" onClose={() => showMarketTable(false)}>
              正在准备收盘表…
            </Sheet>
          }
        >
          <MarketTable
            quote={quote}
            directories={directories}
            pins={pins}
            cooldown={cooldown}
            now={now}
            retryAt={time => {
              setNow(Date.now())
              setRetryAt(time)
            }}
            close={() => showMarketTable(false)}
            pick={code => {
              choose(code)
              showMarketTable(false)
              requestAnimationFrame(() => {
                codeField.current?.focus()
                codeField.current?.select()
              })
            }}
          />
        </Suspense>
      )}
      {closing && (
        <Suspense
          fallback={
            <Sheet title="收盘概览" onClose={() => showClosing(false)}>
              正在打开收盘概览…
            </Sheet>
          }
        >
          <ClosingSheet
            now={now}
            series={series}
            cooldown={cooldown}
            retryAt={time => {
              setNow(Date.now())
              setRetryAt(time)
            }}
            close={() => showClosing(false)}
          />
        </Suspense>
      )}
      {long && (
        <Suspense
          fallback={
            <Sheet title="千日行情" onClose={() => showLong(false)}>
              正在打开历史行情…
            </Sheet>
          }
        >
          <LongSheet
            initial={symbol}
            now={now}
            cooldown={cooldown}
            retryAt={time => {
              setNow(Date.now())
              setRetryAt(time)
            }}
            close={() => showLong(false)}
          />
        </Suspense>
      )}
      {minutes && (
        <Suspense
          fallback={
            <Sheet title="本机五分钟线" onClose={() => showMinutes(false)}>
              正在打开本机查看器…
            </Sheet>
          }
        >
          <FiveSheet quote={quote} close={() => showMinutes(false)} />
        </Suspense>
      )}
      {historical && (
        <Suspense
          fallback={
            <Sheet title="指数对照" onClose={() => showHistory(false)}>
              正在打开历史日线…
            </Sheet>
          }
        >
          <HistorySheet
            initial={symbol}
            series={series}
            save={setSeries}
            cooldown={cooldown}
            now={now}
            retryAt={time => {
              setNow(Date.now())
              setRetryAt(time)
            }}
            close={() => showHistory(false)}
          />
        </Suspense>
      )}
      {basket && (
        <Suspense
          fallback={
            <Sheet title="多股查询" onClose={() => showBasket(false)}>
              正在打开选股…
            </Sheet>
          }
        >
          <QuoteBasket
            current={symbol}
            pins={pins}
            replies={replies}
            snapshot={group}
            folders={directories}
            update={acceptGroup}
            now={now}
            cooldown={cooldown}
            retryAt={time => {
              setNow(Date.now())
              setRetryAt(time)
            }}
            pick={code => {
              choose(code)
              showBasket(false)
              requestAnimationFrame(() => codeField.current?.focus())
            }}
            close={() => showBasket(false)}
          />
        </Suspense>
      )}
      {names && (
        <Suspense
          fallback={
            <Sheet title="按名称找代码" onClose={() => showNames(false)}>
              正在打开本机搜索…
            </Sheet>
          }
        >
          <NameDirectory
            data={directories}
            update={updateDirectories}
            keyword={symbol ? '' : input}
            cooldown={cooldown}
            retryAt={time => {
              setNow(Date.now())
              setRetryAt(time)
            }}
            close={() => showNames(false)}
            pick={code => {
              choose(code)
              showNames(false)
              requestAnimationFrame(() => {
                codeField.current?.focus()
                codeField.current?.select()
              })
            }}
          />
        </Suspense>
      )}
      {breadthVisible && (
        <Breadth
          value={breadth}
          busy={fetchingBreadth}
          waiting={waiting}
          cooldown={cooldown}
          error={breadthError}
          query={() => void queryBreadth()}
          dismiss={() => {
            setBreadthVisible(false)
            setBreadth(undefined)
            setBreadthError('')
            marketButton.current?.focus()
          }}
        />
      )}
      <form
        className="online-form"
        onSubmit={e => {
          e.preventDefault()
          void query()
        }}
      >
        <div className="online-field">
          <Search size={16} />
          <input
            data-first
            ref={codeField}
            aria-label="沪深股票代码"
            placeholder="输入 6 位股票代码"
            autoComplete="off"
            spellCheck={false}
            maxLength={20}
            value={input}
            disabled={waiting}
            onChange={e => choose(e.target.value)}
          />
          {input && (
            <IconButton
              label="清空股票代码"
              disabled={waiting}
              onClick={() => {
                choose('')
                codeField.current?.focus()
              }}
            >
              <X size={14} />
            </IconButton>
          )}
        </div>
        <button type="submit" className="button primary" disabled={waiting || cooldown > 0}>
          {quote || retry ? <RefreshCw size={14} /> : <ArrowRight size={15} />}
          {waiting && !checking && !fetchingBreadth
            ? '查询中…'
            : cooldown
              ? cooldown + ' 秒后重试'
              : action}
        </button>
        {symbol && (
          <IconButton
            label={pins.includes(symbol) ? '移除收藏' : '收藏代码'}
            className="online-star"
            aria-pressed={pins.includes(symbol)}
            onClick={() => pin(symbol)}
          >
            <Star size={18} fill={pins.includes(symbol) ? 'var(--moon)' : 'none'} />
          </IconButton>
        )}
      </form>
      {symbol && (
        <div className="online-source">
          <button
            className="button directory-entry"
            type="button"
            disabled={waiting || cooldown > 0}
            onClick={() => void querySnapshot()}
          >
            {snapshot ? '刷新个股快照' : '查询个股快照'}
          </button>
          <span>赢麻了开放平台 · 另查价格与状态 · 按日缓存</span>
          {(snapshot || snapshotError) && (
            <button className="link" type="button" disabled={waiting} onClick={clearSnapshot}>
              清除快照
            </button>
          )}
        </div>
      )}
      {snapshotError && (
        <div role="alert" className="online-notice">
          {snapshotError}
          {snapshot && ' 保留上次快照。'}
        </div>
      )}
      {symbol && snapshot && snapshot.symbol === symbol && (
        <Suspense fallback={<p role="status">正在展开快照…</p>}>
          <SnapshotPanel s={snapshot} quote={quote} now={now} />
        </Suspense>
      )}
      {listed && (
        <div className="directory-choice">
          <strong>{listed.name}</strong>
          <span>{listed.symbol} · TickFlow 当前名录</span>
          <span>
            {listed.listingDate ? '上市 ' + listed.listingDate : '上市日期待核'} · 交易状态待核
          </span>
        </div>
      )}
      <p className="online-note">
        「查询行情」仅向 A股数据 API 发送代码。日线互核、指数对照和千日行情需另点查询才会发送给
        TickFlow。昨收核对另查发财树。个股快照与盘后分时另查赢麻了开放平台。按名称查找时，只在载入名录时发送市场和股票类型。市场涨跌不发代码。限个人非商业研究，收藏只在本机保存代码。个人看盘首页没有选中演示股时，可手动查询收藏。
      </p>
      {pins.length > 0 && (
        <div className="online-picks">
          <span>收藏</span>
          {pins.map(code => (
            <button
              key={code}
              disabled={waiting}
              aria-pressed={symbol === code}
              onClick={() => choose(code)}
            >
              {examples[code] ?? code}
            </button>
          ))}
        </div>
      )}
      {pinError && <p role="alert">{pinError}</p>}
      {error && (
        <div className="online-notice" role="alert">
          <CircleAlert size={15} />
          <div>
            {error}
            {quote && ' 下方保留上次查询结果。'}
          </div>
        </div>
      )}
      {waiting && !fetchingBreadth && (
        <div className="online-notice" role="status">
          正在查询 {symbol}{' '}
          {checking === 'snapshot'
            ? '的个股快照'
            : checking === 'minutes'
              ? '的盘后分时'
              : checking === 'reference'
                ? '的 TickFlow 历史日线'
                : checking === 'origin'
                  ? '的发财树昨收参考价'
                  : checking === 'factor'
                    ? '的发财树累计因子'
                    : checking
                      ? '的前复权日线'
                      : quote && '· 下方为上次结果'}
          <button
            type="button"
            className="link"
            onClick={() => void window.guanchao.cancelQuote().catch(() => {})}
          >
            取消查询
          </button>
        </div>
      )}
      {quote ? (
        <Details
          key={quote.symbol + ':' + quote.receivedAt}
          quote={quote}
          now={now}
          replies={replies}
          findAnother={() => {
            codeField.current?.focus()
            codeField.current?.select()
          }}
          minute={{
            ...archive,
            blocked: waiting || cooldown > 0,
            pending: checking === 'minutes',
            choose: date => setArchive({ date }),
            load: date => void checkMinute(date),
          }}
          checks={{
            ...days,
            blocked: waiting || cooldown > 0,
            current: checking === 'origin' || checking === 'factor' ? checking : undefined,
            clear: () => setDays({}),
            request: file => void checkDay(file),
          }}
          basis={{
            mode: 'basis',
            history: adjusted,
            loading: checking === 'basis',
            blocked: waiting || cooldown > 0,
            error: basisError,
            request: () => void checkBasis('basis'),
          }}
          reference={{
            mode: 'reference',
            history: reference,
            loading: checking === 'reference',
            blocked: waiting || cooldown > 0,
            error: referenceError,
            request: () => void checkBasis('reference'),
          }}
        />
      ) : snapshot ? null : (
        <div className="online-start">
          <ChartCandlestick size={29} strokeWidth={1.4} />
          <h3>输入代码，查看价格与日 K</h3>
          <p>也可以选择下方示例，再点「查询行情」。</p>
          <div className="online-examples">
            {Object.entries(examples).map(([code, name]) => (
              <button
                key={code}
                disabled={waiting}
                aria-pressed={symbol === code}
                onClick={() => choose(code)}
              >
                <strong>{name}</strong>
                <span>{code}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {replies.length > (quote ? 1 : 0) && (
        <div className="online-picks online-recent">
          <span>本次查看</span>
          {replies.map(q => (
            <button
              key={q.symbol}
              aria-pressed={q.symbol === symbol}
              disabled={waiting}
              onClick={() => choose(q.symbol)}
            >
              {q.symbol} · {money(q.bars[0].last)}
              <small>
                {q.bars[0].date}
                {q.stale || q.degraded ? ' · 滞后' : ''}
              </small>
            </button>
          ))}
        </div>
      )}
      <LocalQuoteCheck />
      <p className="online-note online-end">
        关闭后清除面板中的报价。行情不写入演示、研究、模型或模拟账户。每分钟最多 5 次，请核对后使用。
      </p>
    </Sheet>
  )
}
