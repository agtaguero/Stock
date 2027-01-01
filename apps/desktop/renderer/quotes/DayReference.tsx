import { useMemo, useState } from 'react'
import { shanghaiStamp, type OnlineQuote, type DayFile, type FileCheck } from '@stock/contracts'
import {
  amount,
  reviewReferences,
  type AdjustmentDays,
  type RawDays,
  type CheckDay,
} from './dayReferenceReview'
import { ActivityPrecision } from './ActivityPrecision'
import './day-reference.css'

export interface CheckedReferences {
  raw?: RawDays
  factors?: AdjustmentDays
  error?: string
}
export interface ReferenceOptions extends CheckedReferences {
  blocked: boolean
  current?: DayFile
  clear: () => void
  request: (file: DayFile) => void
}

const labels = {
  all: '全部原价日',
  diff: '昨收有别',
  missing: '昨收无法比较',
  market: '两家四价不同',
  residual: '因子换算仍有差异',
}
type Filter = keyof typeof labels
const results = { same: '精确相同', rounds: '到分后相同', apart: '换算后仍有差异', missing: '条件不足' }
const reasons = { price: '价格或高低关系异常', factor: '因子异常', session: '不在已核实的开市日内' }

function receipt(title: string, data: FileCheck) {
  return (
    <div>
      <strong>
        {title} · 接收于 {shanghaiStamp(data.receivedAt)}
      </strong>
      <p>
        共 {data.rows} 行，2025 年以前有效 {data.earlier}，请求日及以后跳过 {data.today}，异常排除{' '}
        {data.rejected}。
      </p>
      {data.sample && (
        <p>
          首例为第 {data.sample.line} 行 · {data.sample.date} · {reasons[data.sample.issue]}。
        </p>
      )}
    </div>
  )
}

function CalendarRow({
  entry,
  quote,
  hasFactor,
}: {
  entry: CheckDay
  quote: OnlineQuote
  hasFactor: boolean
}) {
  const { day, expectedDate, previous, before, at, reference, ratio, adjusted } = entry
  const primary = quote.bars.find(d => d.date === day.date)
  const diff = previous && day.prior !== null ? day.prior - previous.close : null
  const message =
    reference === 'different'
      ? '参考价与前收不同'
      : reference === 'same'
        ? '参考价与前收相同'
        : '无法比较'
  return (
    <article className="reference-reading" aria-label="所选交易日">
      <div className="reference-header">
        <h4>{day.date}</h4>
        <strong data-change={reference}>{message}</strong>
      </div>
      <dl className="reference-metrics">
        <div>
          <dt>当日昨收参考价</dt>
          <dd>{amount(day.prior)}</dd>
        </div>
        <div>
          <dt>{expectedDate ?? '前一交易日'} 收盘</dt>
          <dd>{amount(previous?.close ?? null)}</dd>
        </div>
        <div>
          <dt>参考价减前收</dt>
          <dd>
            {diff !== null && diff > 0 ? '+' : ''}
            {amount(diff)}
          </dd>
        </div>
      </dl>
      {day.prior === null && <p>该日缺少涨跌参考价，保留空缺。</p>}
      {!previous && (
        <p>
          {expectedDate ? '前一开市日缺少可用原价，不跨日找更早的记录。' : '前一开市日超出核对范围。'}
        </p>
      )}
      {hasFactor && (
        <div className="reference-ratio">
          <div className="reference-header">
            <strong>因子换算 · {results[ratio]}</strong>
            <strong>{adjusted === null ? '—' : amount(adjusted) + ' 元'}</strong>
          </div>
          {previous && before && at ? (
            <p>
              {amount(previous.close)} × {before.factor} ÷ {at.factor}
              ，按前一开市日与当日因子换算并四舍五入到分。{adjusted === null && '换算值超出显示范围。'}
            </p>
          ) : (
            <p>需前一开市日收盘与两天的因子，不用其他日期代替。</p>
          )}
        </div>
      )}
      <details className="reference-bars">
        <summary>
          当日原价 ·{' '}
          {primary
            ? entry.sameDate === 'same'
              ? '两家四价一致'
              : '两家四价有差异'
            : '本次仅发财树有记录'}
        </summary>
        <div className="reference-grid">
          <span>元</span>
          <strong>发财树</strong>
          <strong>A股数据 API</strong>
        </div>
        {(
          [
            ['开盘', 'open'],
            ['最高', 'high'],
            ['最低', 'low'],
            ['收盘', 'close'],
          ] as const
        ).map(([title, k]) => {
          const x = primary?.[k === 'close' ? 'last' : k]
          return (
            <div className="reference-grid" data-diff={x !== undefined && x !== day[k] / 10000} key={k}>
              <span>{title}</span>
              <span>{amount(day[k])}</span>
              <span>{x === undefined ? '—' : x.toFixed(2)}</span>
            </div>
          )
        })}
      </details>
    </article>
  )
}

function Review({
  quote,
  raw,
  factors,
}: {
  quote: OnlineQuote
  raw: RawDays
  factors?: AdjustmentDays
}) {
  const view = useMemo(() => {
    try {
      return reviewReferences(quote, raw, factors)
    } catch {
      return null
    }
  }, [quote, raw, factors])
  const [filter, select] = useState<Filter>(view?.counts.different ? 'diff' : 'all')
  const [date, choose] = useState('')
  if (!view) return <p role="alert">日期、来源或文件身份未通过核验。请清除后重新查询。</p>
  const { counts: c, results: all } = view
  const options = {
    all,
    diff: all.filter(d => d.reference === 'different'),
    missing: all.filter(d => d.reference === 'missing'),
    market: all.filter(d => d.sameDate === 'different'),
    residual: all.filter(d => d.ratio === 'apart'),
  }
  const entries = options[filter]
  const cursor = Math.max(
    0,
    entries.findIndex(d => d.day.date === date),
  )
  const entry = entries[cursor]
  return (
    <div className="day-review">
      <div className="reference-overview" role="status">
        <strong>{c.different} 天的昨收参考价与前收不同</strong>
        <p>
          {c.eligible} 个原价日 · 相同 {c.same} · 无法比较 {c.missing}（缺昨收 {c.absent}）
        </p>
        {factors && (
          <p>
            换算后精确相同 {c.exact} · 到分后相同 {c.rounded} · 有差异 {c.apart} · 未核对 {c.unchecked}
          </p>
        )}
      </div>
      <div className="reference-choices">
        <label>
          查看范围
          <select
            value={filter}
            onChange={e => {
              select(e.target.value as Filter)
              choose('')
            }}
          >
            {(Object.keys(labels) as Filter[])
              .filter(k => k !== 'residual' || factors)
              .map(k => (
                <option key={k} value={k}>
                  {labels[k]}（{options[k].length}）
                </option>
              ))}
          </select>
        </label>
        <label>
          交易日
          <select value={entry?.day.date ?? ''} onChange={e => choose(e.target.value)} disabled={!entry}>
            {entries.map(r => (
              <option key={r.day.date} value={r.day.date}>
                {r.day.date}
              </option>
            ))}
            {!entry && <option value="">无记录</option>}
          </select>
        </label>
        <nav aria-label="切换核对日期">
          <button
            type="button"
            className="button"
            disabled={!entry || cursor === 0}
            onClick={() => choose(entries[cursor - 1].day.date)}
          >
            较新
          </button>
          <button
            type="button"
            className="button"
            disabled={cursor + 1 >= entries.length}
            onClick={() => choose(entries[cursor + 1].day.date)}
          >
            较早
          </button>
        </nav>
      </div>
      {entry ? (
        <CalendarRow entry={entry} quote={quote} hasFactor={!!factors} />
      ) : (
        <p role="status">这个范围没有记录。可切回「全部原价日」。</p>
      )}
      <ActivityPrecision quote={quote} raw={raw} />
      <div className="reference-context">
        <p>
          两家原价 · 开高低收一致 {c.aligned} 天，有差异 {c.mismatch} 天。仅发财树 {c.unpaired} 天，仅
          A股数据 API {c.onlyQuote} 天。两次查询的范围可能不同。
        </p>
        {factors && (
          <p>
            因子和原价同日 {c.factorDates} 天，只有因子 {c.factorOnly}{' '}
            天。累计因子是本次取得的版本，无法证明当时已经公布或确定差异原因。
          </p>
        )}
        <details>
          <summary>文件核验与排除项 · 异常 {raw.rejected + (factors?.rejected ?? 0)} 行</summary>
          {receipt('不复权日线', raw)}
          {factors && receipt('累计因子', factors)}
          <p>
            北京时间。只核对从 2025
            年起、查询日前已结束且在日历内的开市日。两份文件单独读取，可能在不同时间修订。
          </p>
        </details>
      </div>
    </div>
  )
}

export default function DayReference({
  quote,
  options,
}: {
  quote: OnlineQuote
  options: ReferenceOptions
}) {
  const { raw, factors, current, blocked, error, request, clear } = options
  return (
    <section className="day-reference" aria-label="昨收参考价核对" aria-busy={!!current}>
      <div className="reference-header">
        <h3>昨收核对 · {quote.symbol}</h3>
        {(raw || error) && (
          <button type="button" className="link" disabled={blocked && !!current} onClick={clear}>
            清除核对
          </button>
        )}
      </div>
      <p>
        发财树日线的昨收用于计算当日涨跌，除权除息时可能与前一交易日收盘不同。只核对历史，不更改上方报价。
      </p>
      <div className="reference-actions">
        <button
          type="button"
          className={'button' + (raw ? '' : ' primary')}
          disabled={blocked}
          onClick={() => request('origin')}
        >
          {current === 'origin' ? '正在取原价…' : raw ? '刷新昨收参考价' : '查询昨收参考价'}
        </button>
        {raw && (
          <button
            type="button"
            className={'button' + (factors ? '' : ' primary')}
            disabled={blocked}
            onClick={() => request('factor')}
          >
            {current === 'factor' ? '正在取因子…' : factors ? '刷新累计因子' : '查询累计因子'}
          </button>
        )}
      </div>
      <p className="reference-hint">
        每次点击会将 {quote.symbol} 发给发财树及其文件下载站。仅供个人研究，查询后可离线切换日期。
        {raw && '刷新原价成功后需另查因子。'}
      </p>
      {error && (
        <p role="alert" className="reference-problem">
          {error}
          {raw && ' 仍显示上次核对。'}
        </p>
      )}
      {raw && <Review key={raw.checkedAt} quote={quote} raw={raw} factors={factors} />}
      <p className="reference-hint">
        来源未给出盘中成交时刻或个股交易状态。参考价尚未向交易所核实，不能补作盘中证据。
      </p>
    </section>
  )
}
