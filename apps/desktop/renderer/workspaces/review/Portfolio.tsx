import { ArrowUpRight, ChevronRight } from 'lucide-react'
import { price, percent } from '@stock/charts'
import { useDesktop } from '../../stores/session'
import { whole, yuan } from '../../local/values'
import { pct } from './Cost'
import { markBook } from './book'
import './portfolio.css'
const tone = (n: number) => (n < 0 ? 'down' : n > 0 ? 'up' : '')
const diff = (n: number) => (n > 0 ? '+' : '') + n.toFixed(2)
const teams: Record<string, string> = { A: 'A 基本面', B: 'B 量化交易', C: 'C 自主综合', 现金: '现金' }

export function Portfolio() {
  const d = useDesktop()
  const item = d.item!
  const q = item.quote
  const book = d.snapshot?.portfolio
  const values = book ? markBook(book, d.quotes) : null
  const holding = values?.holdings.find(row => row.symbol === q.symbol)
  const trace = item.orderTrace
  const decision = trace?.kind === 'target'
  const order = trace?.kind === 'order'
  return (
    <>
      <section className="account-ledger" aria-label="主模拟账户">
        {book && values ? (
          <>
            <div className="book-lead">
              <div>
                <span>总资产 · 元</span>
                <h1>{yuan(values.equity)}</h1>
              </div>
              <div>
                <span>今日</span>
                <strong className={tone(values.daily)}>{percent(values.daily)}</strong>
              </div>
              <div>
                <span>成立以来</span>
                <strong className={tone(values.total)}>{percent(values.total)}</strong>
              </div>
              <div>
                <span>现金 · 元</span>
                <strong>{yuan(book.cashFen)}</strong>
              </div>
            </div>
            <div className="asset-band" aria-hidden>
              {values.allocations.map(row => (
                <i key={row.team} style={{ width: row.actual + '%' }} />
              ))}
            </div>
            <div className="asset-key">
              {values.allocations.map(row => (
                <div key={row.team}>
                  <span>
                    <i />
                    {teams[row.team]}
                  </span>
                  <b>{row.actual.toFixed(1)}%</b>
                  <small>目标 {row.target}%</small>
                </div>
              ))}
            </div>
          </>
        ) : (
          <p>当前快照未提供完整的现金与持仓，暂不计算合计。</p>
        )}
      </section>
      <section className="book-detail" aria-label="个股执行进度">
        <header>
          <h2>{q.name}</h2>
          <span>
            {holding
              ? holding.team + ' 队 · 持有 ' + whole(holding.shares) + ' 股'
              : values
                ? '当前没有持仓'
                : '持仓待核'}
          </span>
        </header>
        {decision ? (
          <>
            <h3>策略未过线，有效目标为 0</h3>
            <ol className="target-path">
              {[
                ['B 队意向', pct(trace.intentBp)],
                ['团队获配', pct(trace.allocationBp)],
                ['主账户折算', pct(trace.proposedBp)],
                ['有效目标', pct(trace.effectiveBp)],
              ].map(([label, value], i) => (
                <li key={label}>
                  <span>{label}</span>
                  <b>{value}</b>
                  {i < 3 && <ChevronRight size={15} />}
                </li>
              ))}
            </ol>
            <p>总监已决定暂不买入。策略没有取得主账户资格，没有这笔模拟委托。</p>
            <button className="link" onClick={() => d.navigate('experiments', '主模拟账户')}>
              查看验证记录 <ArrowUpRight size={14} />
            </button>
          </>
        ) : order ? (
          <>
            <h3>{item.reason}</h3>
            <div className="fill-bar" aria-hidden>
              <i style={{ width: (trace.filled / trace.requested) * 100 + '%' }} />
            </div>
            <div className="book-numbers">
              <span>
                委托 <b>{whole(trace.requested)} 股</b>
              </span>
              <span>
                已成交 <b>{whole(trace.filled)} 股</b>
              </span>
              <span>
                未成交 <b>{whole(trace.requested - trace.filled)} 股</b>
              </span>
              <span>
                限价 <b>{yuan(trace.limitFen)} 元</b>
              </span>
              <span>
                现价 <b>{price(q.price)} 元</b>
              </span>
            </div>
            <button className="link" onClick={() => d.open('order')}>
              查看委托 <ArrowUpRight size={14} />
            </button>
          </>
        ) : (
          <>
            <h3>{item.trial ? '等待总监决定，尚无委托' : '截至这一刻，没有这只股票的委托'}</h3>
            <p>
              {holding
                ? '账户持有的股数包含此前持仓。目标和实际持有的比例分开显示。'
                : '现有研究记录与有效目标分开显示。'}
            </p>
            <button className="link" onClick={() => d.side('why')}>
              看当前依据 <ArrowUpRight size={14} />
            </button>
          </>
        )}
      </section>
      {values && (
        <section className="holding-section">
          <header>
            <h2>持仓偏离</h2>
            <span>偏离为实际减目标，单位为百分点</span>
          </header>
          <div className="holding-row holding-label">
            <span>证券</span>
            <span>股数</span>
            <span>市值 · 元</span>
            <span>目标</span>
            <span>实际</span>
            <span>偏离</span>
          </div>
          {values.holdings.map(p => {
            const delta = p.actual - p.targetBp / 100
            return (
              <button
                className="holding-row"
                key={p.symbol}
                aria-pressed={q.symbol === p.symbol}
                id={'holding-' + p.symbol}
                onClick={() => d.select(p.symbol)}
              >
                <span>
                  <small>{p.team}</small>
                  {p.quote.name}
                </span>
                <span>{whole(p.shares)}</span>
                <span>{yuan(p.value)}</span>
                <span>{pct(p.targetBp)}</span>
                <b>{p.actual.toFixed(2)}%</b>
                <span className="deviation">
                  <i aria-hidden>
                    <em
                      style={{
                        left: delta > 0 ? '50%' : 'auto',
                        right: delta < 0 ? '50%' : 'auto',
                        width: Math.min(50, Math.abs(delta) * 10) + '%',
                      }}
                    />
                  </i>
                  {diff(delta)}
                </span>
              </button>
            )
          })}
          <p>
            取同一时刻的持仓与演示报价估值。现金包含尚未成交部分的资金，未单列冻结金额。D
            队只使用实验账户。
          </p>
        </section>
      )}
    </>
  )
}
