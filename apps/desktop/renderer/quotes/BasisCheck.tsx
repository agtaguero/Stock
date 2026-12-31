import { useState } from 'react'
import { shanghaiStamp, type AdjustedHistory, type OnlineQuote } from '@stock/contracts'
import { Segmented } from '@stock/ui'
import { compareDays, fields, gap, priceText, type PriceField } from './basis'

export interface BasisProps {
  history?: AdjustedHistory
  blocked: boolean
  loading: boolean
  request: () => void
  error: string
}

export function BasisCheck({
  quote,
  now,
  options,
}: {
  quote: OnlineQuote
  now: number
  options: BasisProps
}) {
  const [field, setField] = useState<PriceField>('last')
  const [onlyDifferences, setOnlyDifferences] = useState(false)
  const { history, blocked, loading, request, error } = options
  const report = history ? compareDays(quote, history) : null
  const rows = report?.rows.filter(row => !onlyDifferences || row.differences?.length !== 0)
  return (
    <section className="basis-check" aria-label="原价与前复权日线核对">
      <div className="basis-load">
        <div>
          <strong>对照同一只股票的两种价格</strong>
          <p className="online-note">
            点击查询会向同一行情源另发一次 {quote.symbol}，只取最多 30 条日线。原价和日 K 保持不变。
          </p>
        </div>
        <button className="button" type="button" onClick={request} disabled={blocked}>
          {loading ? '查询前复权中…' : history ? '刷新前复权日线' : '查询前复权日线'}
        </button>
      </div>
      {error && (
        <p role="alert">
          {error}
          {history ? ' 仍显示上次核对。' : ''}
        </p>
      )}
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
            只核对北京时间 {report.cutoff} 之前的日期，排除 {report.skipped} 日。前复权接收于{' '}
            {shanghaiStamp(history.receivedAt)}。
            {history.identity === 'request-only'
              ? '前复权响应未回显代码，按请求关联。'
              : history.identity === 'code-only'
                ? '前复权响应只回显代码。'
                : '前复权响应已核对市场和代码。'}
          </p>
          {(history.stale ||
            history.degraded ||
            now < history.checkedAt ||
            now - history.receivedAt >= 300000) && (
            <p className="online-notice" role="status">
              {history.stale ? '前复权返回旧缓存。' : ''}
              {history.degraded ? '前复权服务已降级。' : ''}
              {now < history.checkedAt ? '本机时钟倒退，请核对。' : ''}
              {now - history.receivedAt >= 300000 ? '前复权接收已超过 5 分钟。' : ''}
            </p>
          )}
          {!report.paired && <p role="status">没有共同的历史日期，无法核对。</p>}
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
                  <table aria-label={fields[field] + '价逐日核对（元）'}>
                    <thead>
                      <tr>
                        <th scope="col">交易日</th>
                        <th scope="col">原价</th>
                        <th scope="col">前复权</th>
                        <th scope="col">前复权 − 原价</th>
                        <th scope="col">四价差异项</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map(({ date, raw, forward, differences }) => (
                        <tr key={date}>
                          <th scope="row">{date}</th>
                          <td>{raw ? raw[field].toFixed(2) : '—'}</td>
                          <td>{forward ? priceText(forward[field]) : '—'}</td>
                          <td>{raw && forward ? gap(raw[field], forward[field]) : '—'}</td>
                          <td>
                            {differences === null
                              ? raw
                                ? '仅原价'
                                : '仅前复权'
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
        价格单位为元。口径按服务方文档标注，前复权历史可能重新计算。差异不能单独证明除权除息，前复权也不能代替交易所昨收基准。两个接口来自同一服务。
      </p>
    </section>
  )
}
