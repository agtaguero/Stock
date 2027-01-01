import { useState } from 'react'
import {
  shanghaiStamp,
  type AdjustedHistory,
  type ReferenceHistory,
  type OnlineQuote,
} from '@stock/contracts'
import { Segmented } from '@stock/ui'
import { ActivityCheck } from './ActivityCheck'
import { compareDays, compareReference, fields, gap, priceText, type PriceField } from './basis'

interface CheckProps {
  blocked: boolean
  loading: boolean
  request: () => void
  error: string
}

export type BasisProps = CheckProps & { mode: 'basis'; history?: AdjustedHistory }
export type ReferenceProps = CheckProps & { mode: 'reference'; history?: ReferenceHistory }

export function BasisCheck({
  quote,
  now,
  options,
}: {
  quote: OnlineQuote
  now: number
  options: BasisProps | ReferenceProps
}) {
  const [field, setField] = useState<PriceField>('last')
  const [onlyDifferences, setOnlyDifferences] = useState(false)
  const { mode, history, blocked, loading, request, error } = options
  const external = mode === 'reference'
  const other = external ? 'TickFlow' : '前复权'
  const primary = external ? 'A股数据 API' : '原价'
  const delta = external ? '后者 − 前者' : '前复权 − 原价'
  const report = history
    ? external
      ? compareReference(quote, history)
      : compareDays(quote, history)
    : null
  const rows = report?.rows.filter(row => !onlyDifferences || row.differences?.length !== 0)
  return (
    <section
      className="basis-check"
      aria-label={external ? '跨服务历史日线互核' : '原价与前复权日线核对'}
    >
      <div className="basis-load">
        <div>
          <strong>{external ? '对照同一只股票的两份历史原价' : '对照同一只股票的两种价格'}</strong>
          <p className="online-note">
            {external ? (
              <>
                点击查询会把 {quote.symbol} 单独发送给
                TickFlow（free-api.tickflow.org）。免注册，只查最多 30 条历史日线，不更新上方报价。
              </>
            ) : (
              <>
                点击查询会向同一行情源另发一次 {quote.symbol}，只取最多 30 条日线。原价和日 K 保持不变。
              </>
            )}
          </p>
        </div>
        <button className="button" type="button" onClick={request} disabled={blocked}>
          {loading ? '查询' + other + '中…' : (history ? '刷新' : '查询') + other + '日线'}
        </button>
      </div>
      {error && (
        <p role="alert">
          {error}
          {history ? ' 仍显示上次核对。' : ''}
        </p>
      )}
      {history && !report && <p role="alert">代码、用途、时间或价格口径不符，停止互核。</p>}
      {history && report && rows && (
        <>
          <div className="basis-totals" role="status">
            <span>
              共同日期 <b>{report.paired}</b>
            </span>
            <span>
              四价一致 <b>{report.equal}</b>
            </span>
            <span>
              四价有差异 <b>{report.changed}</b>
            </span>
            <span>
              仅单侧 <b>{report.single}</b>
            </span>
          </div>
          <p className="online-note">
            只核对北京时间 {report.cutoff} 之前的日期，排除 {report.skipped} 日。{other}接收于{' '}
            {shanghaiStamp(history.receivedAt)}。
            {history.identity === 'request-only'
              ? other + '响应未回显代码，按请求关联。'
              : history.identity === 'code-only'
                ? other + '响应只回显代码。'
                : other + '响应已核对市场和代码。'}
          </p>
          {(history.stale ||
            history.degraded ||
            now < history.checkedAt ||
            now - history.receivedAt >= 300000) && (
            <p className="online-notice" role="status">
              {history.stale ? other + '返回旧缓存。' : ''}
              {history.degraded ? other + '服务已降级。' : ''}
              {now < history.checkedAt ? '本机时钟倒退，请核对。' : ''}
              {now - history.receivedAt >= 300000 ? other + '接收已超过 5 分钟。' : ''}
            </p>
          )}
          {!report.paired && <p role="status">没有共同的历史日期，无法核对。</p>}
          {external && report.paired > 0 && (
            <ActivityCheck
              key={history.requestedAt + '-' + history.checkedAt}
              quote={quote}
              history={history}
            />
          )}
          {report.rows.length > 0 && (
            <>
              <div className="basis-controls">
                <Segmented
                  label="选择对照价格"
                  value={field}
                  onChange={setField}
                  options={[
                    ['last', '收盘'],
                    ['open', '开盘'],
                    ['high', '最高'],
                    ['low', '最低'],
                  ]}
                />
                <label>
                  <input
                    type="checkbox"
                    checked={onlyDifferences}
                    onChange={e => setOnlyDifferences(e.currentTarget.checked)}
                  />
                  只看差异和单侧
                </label>
              </div>
              {rows.length ? (
                <div className="online-table" tabIndex={0} role="region" aria-label="逐日对照，单位元">
                  <table role="table" aria-label={fields[field] + '价逐日核对（元）'}>
                    <thead role="rowgroup">
                      <tr role="row">
                        <th scope="col" role="columnheader">
                          交易日
                        </th>
                        <th scope="col" role="columnheader">
                          {primary}
                        </th>
                        <th scope="col" role="columnheader">
                          {other}
                        </th>
                        <th scope="col" role="columnheader">
                          {delta}
                        </th>
                        <th scope="col" role="columnheader">
                          四价差异项
                        </th>
                      </tr>
                    </thead>
                    <tbody role="rowgroup">
                      {rows.map(({ date, raw, peer, differences }) => (
                        <tr role="row" key={date}>
                          <th scope="row" role="rowheader">
                            {date}
                          </th>
                          <td role="cell" data-price={primary}>
                            {raw ? raw[field].toFixed(2) : '—'}
                          </td>
                          <td role="cell" data-price={other}>
                            {peer ? priceText(peer[field]) : '—'}
                          </td>
                          <td role="cell" data-price={delta}>
                            {raw && peer ? gap(raw[field], peer[field]) : '—'}
                          </td>
                          <td role="cell" data-change={differences?.length ? 'yes' : 'no'}>
                            {differences === null
                              ? raw
                                ? '仅' + primary
                                : '仅' + other
                              : differences.map(k => fields[k]).join('、') || '一致'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p role="status">没有差异或单侧记录。</p>
              )}
            </>
          )}
        </>
      )}
      <p className="online-note">
        {external
          ? '价格单位为元。TickFlow 按不复权请求。日线日期不能证明成交时刻或交易所昨收。两家服务的上游独立性待核，差异请检查口径、修订和日期。'
          : '价格单位为元。口径按服务方文档标注，前复权历史可能重新计算。差异不能单独证明除权除息，前复权也不能代替交易所昨收基准。两个接口来自同一服务。'}
      </p>
    </section>
  )
}
