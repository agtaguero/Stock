import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { connectionMessage } from './connection'
import {
  aShareSymbol,
  shanghaiStamp,
  type LongHistory,
  type LongBasis,
  type LongReply,
  type QuoteIssue,
  type PairQuery,
  type AdjustedReply,
} from '@stock/contracts'
import { Segmented, Sheet } from '@stock/ui'
import HistoryCandles from './HistoryCandles'
import { forward, longCutoff } from './longHistory'
import LongPair from './LongPair'
import './history-sheet.css'
import './long-history.css'

const RatioReview = lazy(() =>
  import('./RatioReview').catch(() => ({
    default: () => <p role="alert">比例核对页面未能载入。请检查应用是否完整。</p>,
  })),
)
const basis = { none: '原价', forward: '比例前复权' }
const errors: Partial<Record<QuoteIssue, string>> = {
  clock: '本机时钟异常，请先核对时间。',
  symbol: '请确认沪深个股代码。',
  timeout: '连接超时，稍后可以手动重试。',
  limit: '已达到查询频率限制。',
  empty: '该代码没有返回日线。',
  cancelled: '已取消查询。',
  busy: '上次查询还未结束。',
  format: '证券代码、复权口径或价格与日期检查未通过。',
}
type Props = {
  initial?: string
  now: number
  cooldown: number
  retryAt: (n: number) => void
  close: () => void
}
type View = LongBasis | 'pair' | 'ratio'

function Receipt({ data }: { data: LongHistory }) {
  const label = forward(data) ? '比例前复权' : '原价'
  return (
    <div>
      <b>
        {label} · {data.bars.length} 条
      </b>
      <p>
        {data.identity === 'market-and-code'
          ? '已回显完整代码'
          : data.identity === 'code-only'
            ? '只回显证券代码'
            : '按请求关联代码'}{' '}
        · {data.basisEcho ? '已回显口径' : '复权口径按请求标注'}
      </p>
      <p>
        请求 {shanghaiStamp(data.requestedAt)}
        <br />
        接收 {shanghaiStamp(data.receivedAt)}
        <br />
        校验 {shanghaiStamp(data.checkedAt)}
      </p>
    </div>
  )
}

export default function LongSheet({ initial, now, cooldown, retryAt, close }: Props) {
  const [input, edit] = useState(initial ?? '')
  const symbol = aShareSymbol(input)
  const [series, save] = useState<Partial<Record<LongBasis, LongHistory>>>({})
  const [selected, select] = useState<View>('none')
  const [error, warn] = useState('')
  const [pending, wait] = useState<LongBasis | 'range'>()
  const active = useRef(false)
  const old = Object.values(series)
  const both = !!(series.none && series.forward)
  const options: [View, string][] = []
  if (series.none) options.push(['none', '原价 K 线'])
  if (series.forward) options.push(['forward', '复权 K 线'])
  if (both) options.push(['pair', '同日价格'], ['ratio', '复权比例'])
  const target = selected === 'pair' || selected === 'ratio' ? undefined : series[selected]
  const blocked = old.some(q => now < q.checkedAt)
  useEffect(
    () => () => {
      if (active.current) {
        active.current = false
        void window.guanchao.cancelQuote().catch(() => {})
      }
    },
    [],
  )
  function reset(code: string) {
    if (active.current) return
    save({})
    warn('')
    edit(code)
    select('none')
  }
  async function compareRange(q: PairQuery): Promise<AdjustedReply | undefined> {
    if (!symbol || q.symbol !== symbol || !both || active.current || cooldown || blocked) return
    active.current = true
    wait('range')
    const reply = await window.guanchao
      .rangeAdjusted(q)
      .catch(() => ({ ok: false as const, issue: 'network' as const, retryAt: undefined }))
    if (!active.current) return
    active.current = false
    wait(undefined)
    retryAt(reply.retryAt ?? 0)
    return reply
  }
  async function request(adjust: LongBasis) {
    if (!symbol || active.current || cooldown) return
    active.current = true
    wait(adjust)
    warn('')
    const r: LongReply = await window.guanchao
      .longHistory({ symbol, adjust })
      .catch(() => ({ ok: false as const, issue: 'network' as const }))
    if (!active.current) return
    active.current = false
    wait(undefined)
    retryAt(r.retryAt ?? 0)
    const previous = series[adjust]
    const fail = (message: string) =>
      warn(basis[adjust] + ' · ' + message + (previous ? ' 仍显示上次结果。' : ''))
    if (!r.ok) return fail(connectionMessage(r, errors[r.issue] ?? '未能取得历史数据，请稍后手动重试。'))
    const q = r.history
    if (q.symbol !== symbol || forward(q) !== (adjust === 'forward')) return fail('代码或口径不符。')
    try {
      longCutoff(q)
      if (old.some(s => q.requestedAt < s.checkedAt)) return fail('本机时间倒退。')
      if (previous) {
        const before = longCutoff(previous)
        const prior = previous.bars.find(b => b.date < before)
        const received = q.bars.find(b => b.date < before)
        if (
          previous.bars[0].date > q.bars[0].date ||
          (prior && (!received || prior.date > received.date)) ||
          (!previous.degraded && !previous.stale && (q.degraded || q.stale))
        )
          return fail('日期倒退或质量下降。')
      }
    } catch {
      return fail('日线核对未通过。')
    }
    save({ ...series, [adjust]: q })
    select(series[adjust === 'none' ? 'forward' : 'none'] ? 'pair' : adjust)
  }
  return (
    <Sheet className="history-sheet long-sheet" title="千日行情" onClose={close}>
      <p>
        沪深个股 · TickFlow 免注册历史日线，每次最多 1,000 条。下方两种查询只发送当前代码和所选口径到
        free-api.tickflow.org。盘中不实时更新，关窗后清除。复权比例页可另选 A股数据核对两天价格。
      </p>
      <div className="long-query">
        <label htmlFor="long-code">股票代码</label>
        <input
          type="text"
          maxLength={20}
          data-first
          value={input}
          id="long-code"
          onChange={e => reset(e.target.value)}
          autoComplete="off"
          disabled={!!pending}
          placeholder="如 600667"
        />
        {(['none', 'forward'] as const).map(k => (
          <button
            className="button"
            key={k}
            type="button"
            disabled={!symbol || !!pending || cooldown > 0}
            onClick={() => void request(k)}
          >
            {pending === k ? '正在查询…' : (series[k] ? '刷新' : '查询') + basis[k]}
          </button>
        ))}
        <button className="link" type="button" disabled={!input || !!pending} onClick={() => reset('')}>
          清空
        </button>
      </div>
      {input && !symbol && <p role="alert">请输入六位沪深 A 股代码，指数请用「指数对照」。</p>}
      {symbol && (
        <p>
          {symbol} ·{' '}
          {both
            ? '已分别查询两种口径。'
            : old.length
              ? '另查一种口径后可按同一天比较。'
              : '只在点击查询后联网。'}
        </p>
      )}
      {cooldown > 0 && <p role="status">{cooldown} 秒后可再次手动查询。</p>}
      {error && <p role="alert">{error}</p>}
      {pending === 'range' && (
        <p role="status">
          正在核对两天的前复权…
          <button
            className="link"
            type="button"
            onClick={() => void window.guanchao.cancelQuote().catch(() => {})}
          >
            取消核对
          </button>
        </p>
      )}
      {old.length > 0 && (
        <>
          <div className="long-tools">
            <Segmented
              label="千日图表"
              className="candles-choice"
              value={selected}
              options={options}
              onChange={select}
            />
            <details className="long-evidence">
              <summary>请求与回执 · 北京时间</summary>
              <div className="long-sources">
                {old.map(x => (
                  <Receipt key={x.basis} data={x} />
                ))}
              </div>
            </details>
          </div>
          {old.map(
            q =>
              (q.stale || q.degraded) && (
                <p className="daily-alert" key={q.basis}>
                  {forward(q) ? '比例前复权' : '原价'}
                  {q.stale ? ' · 旧缓存' : ''}
                  {q.degraded ? ' · 服务降级' : ''}
                </p>
              ),
          )}
          {blocked ? (
            <p role="alert">本机时钟早于上次校验，暂停绘图。</p>
          ) : target ? (
            <HistoryCandles
              key={target.basis + target.checkedAt}
              q={target}
              other={selected === 'none' ? series.forward : series.none}
            />
          ) : selected === 'ratio' && series.none && series.forward ? (
            <Suspense fallback={<p role="status">正在核对相邻日价格…</p>}>
              <RatioReview
                key={series.none.checkedAt + '-' + series.forward.checkedAt}
                raw={series.none}
                adjusted={series.forward}
                access={{ now, disabled: !!pending || cooldown > 0, load: compareRange }}
              />
            </Suspense>
          ) : series.none && series.forward ? (
            <LongPair
              key={series.none.checkedAt + '-' + series.forward.checkedAt}
              raw={series.none}
              adjusted={series.forward}
            />
          ) : null}
          <p>
            开市日历覆盖 2022 至 2027
            年。两次查询按较早的请求日截止，排除当天。原价按分校验，比例前复权的图上价格取六位小数，仅用于个人历史对照。不会写入模拟账本或触发交易。
          </p>
        </>
      )}
    </Sheet>
  )
}
