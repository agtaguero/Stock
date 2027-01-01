import { useEffect, useMemo, useRef, useState } from 'react'
import { Sheet } from '@stock/ui'
import {
  shanghaiStamp,
  tableDate,
  type OnlineQuote,
  type SessionReply,
  type SessionFactorTable,
  type SessionFactorReply,
  type SessionTable,
  type SessionStock,
} from '@stock/contracts'
import type { Directories } from './directory'
import { connectionMessage } from './connection'
import {
  compareDay,
  previousTableDate,
  rowCounts,
  rowDirection,
  safePercent,
  selectRows,
  tableRows,
  type Venue,
  type Order,
} from './sessionRows'
import { TablePrecision } from './ActivityPrecision'
import {
  directions as pairRows,
  follows,
  previousSession,
  verified,
  type Shift,
  type Subset,
} from './sessionShift'
import { ShiftGrid, ShiftRow } from './ShiftGrid'
import { FactorGrid, FactorLine, type FactorControl } from './FactorGrid'
import { verifiedFactors, verifyPair, factorCounts, type Bucket, type Evidence } from './sessionFactors'
import './market-table.css'

type Props = {
  now: number
  cooldown: number
  retryAt: (n: number) => void
  pins: string[]
  directories: Directories
  quote?: OnlineQuote
  pick: (code: string) => void
  close: () => void
}

const pageSize = 8
const fields = ['开盘', '最高', '最低', '收盘', '股数', '金额']
const options: [Venue, string][] = [
  ['all', '沪深'],
  ['SH', '沪市'],
  ['SZ', '深市'],
  ['pinned', '仅收藏'],
]
const orders: [Order, string][] = [
  ['code', '代码升序'],
  ['gains', '涨幅从高到低'],
  ['declines', '涨幅从低到高'],
  ['amount', '成交额从高到低'],
]
const fill = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 })
const quantity = (n: number | null) => (n === null ? '缺项' : fill.format(n))
const yuan = (n: number | null) =>
  n === null ? '缺项' : fill.format(Math.floor(n / 100)) + '.' + String(n % 100).padStart(2, '0')
function Values({
  entry,
  factors,
  shift,
  quote,
  date,
  pick,
  busy,
  name,
}: {
  entry: SessionStock
  factors?: Evidence
  shift: Shift | null
  quote?: OnlineQuote
  date: string
  pick: Props['pick']
  busy: boolean
  name: string
}) {
  const checks = compareDay(entry, date, quote)
  return (
    <section className="table-selected" aria-label="单行核对">
      <div className="table-tools">
        <strong>
          {entry.symbol}
          {name ? ' · ' + name : ''}
        </strong>
        <b>{yuan(entry.closeFen)} 元</b>
        <b data-move={rowDirection(entry)}>{safePercent(entry)}</b>
        <span>昨收参考 {yuan(entry.priorFen)}</span>
        <button type="button" className="link" disabled={busy} onClick={() => pick(entry.symbol)}>
          只带代码回单股
        </button>
      </div>
      <dl className="table-values">
        {[
          yuan(entry.openFen),
          yuan(entry.highFen),
          yuan(entry.lowFen),
          yuan(entry.closeFen),
          quantity(entry.shares),
          yuan(entry.amountFen),
        ].map((value, i) => (
          <div key={fields[i]}>
            <dt>{fields[i]}</dt>
            <dd>{value}</dd>
            {checks && (
              <dd className="table-mark" data-state={checks[i]}>
                日线{checks[i]}
              </dd>
            )}
          </div>
        ))}
      </dl>
      {shift && <ShiftRow before={shift.prior.get(entry.symbol)?.entry} current={entry} yuan={yuan} />}
      {factors && <FactorLine value={factors} yuan={yuan} />}
      {checks && quote ? (
        <p>
          与主面板 {date} 原价日线比较，来源口径可能不同。
          {quote.evidence.identity === 'request-only'
            ? '主日线未回显代码，按请求关联。'
            : quote.evidence.identity === 'code-only'
              ? '主日线只回显六位代码。'
              : ''}
          {quote.stale || quote.degraded ? '主日线有旧缓存或服务降级标记。' : ''}
        </p>
      ) : (
        <p>未取到这只股票的同日主日线，不补空缺。回单股仅填代码，查价需另点查询。</p>
      )}
      {checks && quote && <TablePrecision entry={entry} date={date} quote={quote} />}
    </section>
  )
}

function TableBody({
  data,
  before,
  control,
  loadBefore,
  forget,
  disabled,
  quote,
  pins,
  directories,
  pick,
  busy,
}: Pick<Props, 'quote' | 'pins' | 'directories' | 'pick'> & {
  data: SessionTable
  busy: boolean
  before?: SessionTable
  control: FactorControl
  loadBefore: () => void
  forget: () => void
  disabled: boolean
}) {
  const [market, setMarket] = useState<Venue>('all')
  const [order, setOrder] = useState<Order>('code')
  const [needle, filter] = useState('')
  const [selection, choose] = useState(quote?.symbol)
  const [cursor, locate] = useState<number | null>(null)
  const rows = useMemo(() => tableRows(data, directories, pins), [data, directories, pins])
  const [group, setGroup] = useState<Subset | null>(null)
  const earlier = previousSession(data.date)
  const previousRows = useMemo(
    () => (before ? tableRows(before, directories, pins) : null),
    [before, directories, pins],
  )
  const matches = useMemo(() => selectRows(rows, market, needle, order), [rows, market, needle, order])
  const previously = useMemo(
    () => (previousRows ? selectRows(previousRows, market, needle, 'code') : null),
    [previousRows, market, needle],
  )
  const shift = useMemo(() => (previously ? pairRows(previously, matches) : null), [previously, matches])
  const [bucket, setBucket] = useState<Bucket | null>(null)
  const figures = useMemo(
    () =>
      before && control.day && control.previous
        ? verifyPair(before, data, control.day, control.previous)
        : null,
    [before, data, control.day, control.previous],
  )
  const report = useMemo(
    () => (shift && figures ? factorCounts(shift, figures) : null),
    [shift, figures],
  )
  const visible = report && bucket ? report.select(bucket) : shift ? shift.select(group) : matches
  function refine(value: Subset | null) {
    setBucket(null)
    setGroup(value)
    locate(null)
  }
  const stats = useMemo(() => rowCounts(visible), [visible])
  const absent = useMemo(() => {
    const present = new Set(rows.map(row => row.entry.symbol))
    return pins.filter(p => !present.has(p))
  }, [rows, pins])
  const held = useMemo(() => visible.findIndex(r => r.entry.symbol === selection), [visible, selection])
  const count = Math.ceil(visible.length / pageSize)
  const page = cursor ?? Math.floor(Math.max(0, held) / pageSize)
  const part = visible.slice(page * pageSize, (page + 1) * pageSize)
  const active = part.find(r => r.entry.symbol === selection) ?? part[0]
  function turn(n: number) {
    const target = visible[n * pageSize]
    if (!target) return
    locate(n)
    choose(target.entry.symbol)
  }
  const names = !!(directories.SH || directories.SZ)
  const directions = [
    ['上涨', stats.up, 'up'],
    ['平盘', stats.flat, 'flat'],
    ['下跌', stats.down, 'down'],
    ['待核', stats.unknown, 'unknown'],
  ] as const
  return (
    <>
      <div className="shift-control">
        {before ? (
          <button
            className="link"
            type="button"
            disabled={busy}
            onClick={() => {
              refine(null)
              forget()
            }}
          >
            清除前日对照
          </button>
        ) : earlier ? (
          <>
            <button type="button" className="button" onClick={loadBefore} disabled={busy || disabled}>
              另查前日 {earlier}
            </button>
            <span>对照两日涨跌 · 只发送前一开市日的日期</span>
          </>
        ) : (
          <span>前一开市日超出已核对的日历范围。</span>
        )}
      </div>
      <div className="table-filters">
        <label>
          查看范围
          <select
            aria-label="查看范围"
            value={market}
            onChange={e => {
              setMarket(e.target.value as Venue)
              refine(null)
            }}
          >
            {options.map(([id, text]) => (
              <option value={id} key={id}>
                {text}
                {id === 'pinned' ? ' · ' + pins.length : ''}
              </option>
            ))}
          </select>
        </label>
        <label>
          表内查找
          <input
            value={needle}
            onChange={e => {
              filter(e.target.value)
              refine(null)
            }}
            placeholder={names ? '代码或已载入的简称' : '代码或开头几位'}
            type="search"
            maxLength={32}
            autoComplete="off"
          />
        </label>
        <label>
          排序
          <select
            aria-label="排序"
            value={order}
            onChange={e => {
              setOrder(e.target.value as Order)
              locate(0)
              choose(undefined)
            }}
          >
            {orders.map(([id, text]) => (
              <option value={id} key={id}>
                {text}
              </option>
            ))}
          </select>
        </label>
        <button
          className="link"
          type="button"
          onClick={() => {
            setMarket('all')
            filter('')
            setOrder('code')
            choose(quote?.symbol)
            refine(null)
          }}
        >
          重置筛选
        </button>
      </div>
      {market === 'pinned' && (
        <p className="table-pins">
          {!pins.length
            ? '还没有收藏代码。可回单股点星形收藏。'
            : absent.length
              ? '本表未见 ' + absent.join('、') + '。不能据此判断停牌。'
              : '本表包含所有收藏代码。'}
        </p>
      )}
      {before &&
        (shift ? (
          <ShiftGrid
            key={market + ':' + needle}
            before={before}
            date={data.date}
            shift={shift}
            selected={group}
            choose={refine}
          />
        ) : (
          <p role="alert">代码重复，无法核对两日方向。</p>
        ))}
      {before && shift && (
        <FactorGrid
          control={control}
          active={bucket}
          report={report}
          select={v => {
            refine(null)
            setBucket(v)
          }}
          day={data.date}
          previous={before.date}
          busy={busy}
          disabled={disabled}
        />
      )}
      <div className="table-tally" role="status">
        <strong>
          匹配 {visible.length} / {rows.length} 条
        </strong>
        {directions.map(([label, n, k]) => (
          <span key={k} data-move={k}>
            {label} {n}
          </span>
        ))}
      </div>
      {!!visible.length && (
        <div className="table-band" aria-hidden>
          {directions.map(([label, n, k]) => (
            <span className={'band-' + k} key={label} style={{ flexGrow: n }} />
          ))}
        </div>
      )}
      {!active ? (
        <p>当前范围没有匹配记录。可换个代码，或重置筛选。</p>
      ) : (
        <>
          <Values
            entry={active.entry}
            factors={report?.checks.get(active.entry.symbol)}
            shift={shift}
            date={data.date}
            name={active.name}
            quote={quote}
            busy={busy}
            pick={pick}
          />
          <div className="table-page">
            <button type="button" className="link" onClick={() => turn(0)} disabled={!page}>
              首页
            </button>
            <button type="button" className="button" onClick={() => turn(page - 1)} disabled={!page}>
              上一页
            </button>
            <span aria-live="polite">
              第 {page + 1} / {count} 页
            </span>
            <button
              type="button"
              className="button"
              onClick={() => turn(page + 1)}
              disabled={page + 1 >= count}
            >
              下一页
            </button>
            <button
              type="button"
              className="link"
              onClick={() => turn(count - 1)}
              disabled={page + 1 >= count}
            >
              末页
            </button>
          </div>
          <div className="table-list" role="group" aria-label="筛选后的收盘记录">
            <div className="table-row table-header" aria-hidden>
              <span>证券代码</span>
              <span>收盘</span>
              <span>涨跌幅</span>
              <span>股数</span>
              <span>成交额（元）</span>
            </div>
            {part.map(({ entry: s, name, pinned }) => (
              <button
                className="table-row"
                type="button"
                key={s.symbol}
                aria-pressed={s === active.entry}
                onClick={() => choose(s.symbol)}
                onKeyDown={e => {
                  if (e.altKey || e.ctrlKey || e.metaKey || !['ArrowDown', 'ArrowUp'].includes(e.key))
                    return
                  e.preventDefault()
                  const adjacent =
                    e.key === 'ArrowDown'
                      ? e.currentTarget.nextElementSibling
                      : e.currentTarget.previousElementSibling
                  if (adjacent instanceof HTMLButtonElement) {
                    adjacent.focus()
                    adjacent.click()
                  }
                }}
              >
                <span>
                  {s.symbol}
                  {pinned ? ' ★' : ''}
                  {name && <small>{name}</small>}
                </span>
                <b>
                  <i>收盘 </i>
                  {yuan(s.closeFen)}
                </b>
                <span data-move={rowDirection(s)}>
                  <i>涨跌 </i>
                  {safePercent(s)}
                </span>
                <span>
                  <i>股数 </i>
                  {quantity(s.shares)}
                </span>
                <span>
                  <i>成交额 </i>
                  {yuan(s.amountFen)}
                </span>
              </button>
            ))}
          </div>
        </>
      )}
      {names && <p>简称来自本窗口已载入的 TickFlow 名录，未核实历史名称与生效日期。</p>}
    </>
  )
}

export default function MarketTable({
  now,
  cooldown,
  retryAt,
  pins,
  directories,
  quote,
  pick,
  close,
}: Props) {
  const [date, edit] = useState(() => previousTableDate(now))
  const [table, save] = useState<SessionTable>()
  const [pending, wait] = useState<false | 'day' | 'prior' | 'factor'>(false)
  const [before, savedPrior] = useState<SessionTable>()
  const [dayFactors, saveFactors] = useState<SessionFactorTable>()
  const [earlierFactors, saveEarlier] = useState<SessionFactorTable>()
  const [factorError, factorWarning] = useState('')
  const [error, warn] = useState('')
  const [priorError, warnPrior] = useState('')
  const [generation, bump] = useState(0)
  const task = useRef<symbol | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const valid = tableDate(date, now)
  function abort() {
    if (task.current === null) return
    task.current = null
    void window.guanchao.cancelQuote().catch(() => {})
  }
  useEffect(() => () => abort(), [])
  function clear() {
    abort()
    wait(false)
    save(undefined)
    clearFactors()
    savedPrior(undefined)
    warn('')
    warnPrior('')
  }
  function change(value: string) {
    clear()
    edit(value)
  }
  function clearFactors() {
    saveFactors(undefined)
    saveEarlier(undefined)
    factorWarning('')
  }

  async function getFactors() {
    if (
      task.current ||
      cooldown ||
      !before ||
      !table ||
      table.date !== date ||
      earlierFactors ||
      !follows(before, table)
    )
      return
    const target = dayFactors ? before.date : date
    const minimum = (dayFactors ?? before).checkedAt
    const at = Date.now()
    if (at < minimum || !tableDate(target, at)) return factorWarning('本机时间或表中日期不符。')
    const token = Symbol()
    task.current = token
    wait('factor')
    factorWarning('')
    const r: SessionFactorReply = await window.guanchao
      .marketFactors(target)
      .catch(() => ({ ok: false as const, issue: 'network' as const }))
    if (token !== task.current) return
    task.current = null
    wait(false)
    retryAt(r.retryAt ?? 0)
    if (!r.ok) {
      const reason =
        r.issue === 'limit'
          ? '请求次数受限，请稍后手动查询。'
          : r.issue === 'format'
            ? '因子表列、日期或代码不符。'
            : r.issue === 'clock'
              ? '本机时钟异常。'
              : r.issue === 'empty'
                ? '当天没有可用因子。'
                : r.issue === 'busy'
                  ? '请等其他查询结束。'
                  : '未取得这一天的因子表。'
      return factorWarning(target + ' · ' + connectionMessage(r, reason))
    }
    if (!verifiedFactors(r.table, target, minimum))
      return factorWarning('因子文件日期、行数或时间不符。')
    if (dayFactors) saveEarlier(r.table)
    else saveFactors(r.table)
  }
  async function get(prior = false) {
    const target = prior ? previousSession(date) : date
    const at = Date.now()
    if (task.current || cooldown || !tableDate(date, at) || !tableDate(target, at)) return
    if (prior && (!table || before || table.date !== date)) return
    const latest = earlierFactors ?? dayFactors ?? before ?? table
    if (latest && at < latest.checkedAt) return warn('本机时间倒退，请核对。')
    const token = Symbol()
    task.current = token
    wait(prior ? 'prior' : 'day')
    if (!prior) warn('')
    warnPrior('')
    const fail = prior ? warnPrior : warn
    const r: SessionReply = await window.guanchao
      .marketTable(target)
      .catch(() => ({ ok: false as const, issue: 'network' as const }))
    if (token !== task.current) return
    task.current = null
    wait(false)
    retryAt(r.retryAt ?? 0)
    if (!r.ok) {
      const reason =
        r.issue === 'format'
          ? '文件列、日期、代码或数值未通过检查。'
          : r.issue === 'clock'
            ? '本机时钟异常，请核对北京时间。'
            : r.issue === 'busy'
              ? '有其他查询尚未结束。'
              : r.issue === 'limit'
                ? '请求次数受限，请稍后手动查询。'
                : r.issue === 'empty'
                  ? '该日文件没有可显示的沪深记录。'
                  : '未取得这一天的收盘表。'
      fail(connectionMessage(r, reason))
      return
    }
    const t = r.table
    if (
      t.requestedAt > t.receivedAt ||
      t.receivedAt > t.checkedAt ||
      (latest && t.requestedAt < latest.checkedAt)
    )
      return fail('本机时间倒退，请核对。')
    if (t.date !== target || !verified(t)) return fail('日期、来源或行数不符。')
    if (prior) {
      if (!table || !follows(t, table)) return fail('前日和当日的日期或先后次序不符。')
      savedPrior(t)
      return
    }
    savedPrior(undefined)
    clearFactors()
    save(t)
    bump(n => n + 1)
  }
  return (
    <Sheet
      className="online-sheet table-sheet"
      title="沪深收盘表"
      onClose={() => {
        abort()
        close()
      }}
    >
      <p>手动取一天的原价日线。只向发财树发送日期，服务可见网络地址。筛选和收藏留在本机，关闭后清除。</p>
      <form
        className="table-tools table-date"
        onSubmit={e => {
          e.preventDefault()
          void get()
        }}
      >
        <label>
          收盘日期
          <input
            type="date"
            ref={input}
            data-first=""
            min="2025-01-02"
            max={previousTableDate(now) || undefined}
            value={date}
            onChange={e => change(e.target.value)}
          />
        </label>
        <button className="button primary" type="submit" disabled={!!pending || !!cooldown || !valid}>
          {pending === 'factor'
            ? '正在核对因子…'
            : pending === 'prior'
              ? '正在核对前日…'
              : pending
                ? '正在查询…'
                : table
                  ? '手动刷新收盘表'
                  : '查询收盘表'}
        </button>
        {pending ? (
          <button
            type="button"
            className="link"
            onClick={() => {
              abort()
              wait(false)
              if (pending === 'factor') factorWarning('已取消因子查询。')
              else if (pending === 'prior') warnPrior('已取消查询。')
              else warn('已取消查询。')
            }}
          >
            取消查询
          </button>
        ) : (
          <button
            type="button"
            className="link"
            disabled={!table && !error}
            onClick={() => {
              clear()
              input.current?.focus()
            }}
          >
            清除收盘表
          </button>
        )}
        {cooldown > 0 && <span>请等 {cooldown} 秒</span>}
      </form>
      {!valid && <p role="status">请选择今天以前的开市日，日历覆盖 2025 至 2027 年。</p>}
      {(error || priorError) && (
        <p role="alert">
          {error}
          {error && table ? ' 保留上次结果。' : ''}
          {priorError && '前日收盘表 · ' + priorError + ' 仍可查看当日表。'}
        </p>
      )}
      {table ? (
        <>
          <div className="table-stamp">
            <strong>
              {table.date} · {pending === 'day' || error ? '上次结果' : '历史收盘'}
            </strong>
            <span>
              已读 {table.total} 行 · 范围外 {table.outside} · 价格异常 {table.badPrice} · 量额异常{' '}
              {table.badActivity}
            </span>
          </div>
          {now < (earlierFactors ?? dayFactors ?? before ?? table).checkedAt && (
            <p role="alert">本机时钟与上次校验时刻不符。</p>
          )}
          <details>
            <summary>查看来源、单位和核对时间</summary>
            <p>
              发财树 MoneyTree · 按交易日提供的原价文件。北京时间发起 {shanghaiStamp(table.requestedAt)}
              ，收到 {shanghaiStamp(table.receivedAt)}，校验 {shanghaiStamp(table.checkedAt)}。
            </p>
            <p>
              只统计表内通过核对的沪深 A 股代码。股数按每手 100
              股换算，金额由千元换成元。两者都不含盘后交易。价格、昨收参考和金额用元。
            </p>
            <p>
              涨跌按本表收盘对昨收参考计算，后者可能因除权除息而异于上次收盘。缺参考价单列。未提供可核实的盘中时钟、个股交易状态或当时可见版本。
            </p>
          </details>
          <TableBody
            key={generation}
            before={before}
            disabled={!!cooldown || !valid}
            loadBefore={() => void get(true)}
            forget={() => {
              clearFactors()
              savedPrior(undefined)
            }}
            control={{
              day: dayFactors,
              previous: earlierFactors,
              error: factorError,
              read: () => void getFactors(),
              clear: clearFactors,
            }}
            data={table}
            pins={pins}
            quote={quote}
            directories={directories}
            pick={pick}
            busy={!!pending}
          />
        </>
      ) : (
        <div className="table-prompt">
          <h3>先选一天，再在表里找股票</h3>
          <p>
            可查代码、筛出收藏、按涨跌幅或成交额排序。若之前载入过沪市或深市名录，还能在表内找简称。日期变更后需另点查询。
          </p>
        </div>
      )}
      <p>仅供个人盘后研究。缺行不能说明停牌，收盘表不代表当前行情。不会加入研究、通知或模拟交易。</p>
    </Sheet>
  )
}
