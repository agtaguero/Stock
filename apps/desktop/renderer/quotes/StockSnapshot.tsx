import { shanghaiStamp, type OnlineQuote, type StockSnapshot } from '@stock/contracts'
import { snapshotReview } from './snapshotReview'
import { count, money } from './DayChart'
import './stock-snapshot.css'

const yuan = (x: number | null) => (x === null ? '—' : money(x / 100))
const flag = (x: boolean | null, label: string) =>
  x === null ? label + ' 未提供' : (x ? '标为' : '未标') + label

export default function SnapshotPanel({
  s,
  quote,
  now,
  pinned = false,
  priorDay = false,
}: {
  s: StockSnapshot
  quote?: OnlineQuote
  now: number
  pinned?: boolean
  priorDay?: boolean
}) {
  const paired = snapshotReview(s, quote)
  const today = shanghaiStamp(now).slice(0, 10)
  const rows = [
    ['价格 · 元', yuan(s.closeFen), paired?.price],
    ['成交量 · 股', count(s.shares), paired?.volume],
    ['成交额 · 元', yuan(s.amountFen), paired?.amount],
  ]
  return (
    <section className="stock-snapshot" aria-label="个股价格与状态">
      <div className="stock-stamps">
        <strong>{s.symbol}</strong>
        <span>{s.date} 行情</span>
        <span className="online-badge">
          {now < s.checkedAt ? '请核对本机时间' : today === s.date ? '当日快照' : '历史快照'}
        </span>
        <span className="flag">{flag(s.suspended, '停牌')}</span>
        <span className="flag">{flag(s.special, 'ST')}</span>
      </div>
      <dl>
        {rows.map(([label, value, comparison]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
            {comparison && (
              <dd className="stock-check" data-diff={comparison === '不同'}>
                日线{comparison}
              </dd>
            )}
          </div>
        ))}
      </dl>
      <p>
        {paired ? (
          <>
            {priorDay && '当前对照用的是上次成功的日线。'}
            对照 A股数据{paired.latest ? '最新一条' : '同日历史'}原价日线。
            {paired.requestOnly && '日线按请求代码关联。'}
            {paired.delayed && '日线有延迟或降级。'}两路采样时刻可能不同。
          </>
        ) : quote ? (
          '主行情没有唯一的同日记录，暂不比较。'
        ) : pinned ? (
          '本页日线尚无这只股票的结果。可单独点击查询本页，快照不会填入日线。'
        ) : (
          '在上方按回车可另查日线，有共同日期时核对价量额。'
        )}
      </p>
      <p>
        数据来自赢麻了开放平台 · 回显六位代码。{s.sampledLabel ? '采样时刻未核实' : '未提供采样标记'}
        ，按自然日缓存。标记只反映来源记录，不能确认当前可交易。
      </p>
      <details>
        <summary>本机接收 {shanghaiStamp(s.receivedAt)} · 上海时间</summary>
        <p>
          发出 {shanghaiStamp(s.requestedAt)} · 核对完成 {shanghaiStamp(s.checkedAt)}
          。交易所成交时刻和公告状态待核，缺项用「—」表示。
        </p>
      </details>
    </section>
  )
}
