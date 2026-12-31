import { useState } from 'react'
import { CalendarRange, NotebookPen } from 'lucide-react'
import record from '../../../../docs/evidence/p2/terms.json'
import { yuan } from './month'
import { count } from './formatting'
import './tenure.css'

const short = (iso: string) => iso.slice(5, 10).replace('-', '/')
const when = (iso: string) => short(iso) + ' ' + iso.slice(11, 19)
const worst = record.days.find(d => d.day === record.worstDay)!
const last = record.days.at(-1)!
const peak = record.days.find(d => d.navFen === record.closePeakFen)!
const drawdown = Math.max(...record.days.map(d => d.drawdownFen))

export default function Tenure() {
  const [index, select] = useState(1)
  const active = record.terms[index]!
  const change = record.changes.find(c => c.term === active.term)
  const call = record.calls.find(c => c.author === active.term)!
  const cancel = record.releases.find(c => c.term === active.term)
  const prior = record.terms[index - 1]
  return (
    <section aria-label="原账户经理交接" className="terms-view">
      <div className="terms-track" role="group" aria-label="按任期查看原账户净资产变化">
        {record.terms.map((t, i) => (
          <button
            type="button"
            aria-label={'查看任期 ' + t.term}
            key={t.term}
            aria-pressed={i === index}
            onClick={() => select(i)}
          >
            <span>
              <b>{t.term}</b> <small>{t.model}</small>
            </span>
            <strong>{yuan(t.gainFen, true)}</strong>
            <span>
              {short(t.start)} – {short(t.through)}
            </span>
          </button>
        ))}
      </div>
      <p className="terms-sum">
        原账户 · 三段合计 <b>{yuan(record.navFen - record.capitalFen, true)} 元</b>
        <span>含交易费用 {yuan(record.feesFen)} 元。任期按交接时的资产衔接，未计研究费用。</span>
      </p>
      <div className="month-orders terms-detail" aria-live="polite" aria-atomic>
        <section className="month-order" aria-label="任期交割">
          <h4>
            <CalendarRange size={16} aria-hidden />
            {active.term} · {change ? '接手原账户' : '初始账户'}
          </h4>
          <dl>
            <div>
              <dt>{when(active.start)}</dt>
              <dd>{yuan(active.startFen)} 元</dd>
            </div>
            <div>
              <dt>{when(active.through)}</dt>
              <dd>{yuan(active.endFen)} 元</dd>
            </div>
            <div>
              <dt>计入费用</dt>
              <dd>{yuan(active.feesFen)} 元</dd>
            </div>
          </dl>
          {change ? (
            <>
              <p>
                从 {prior!.term} 接手现金 {yuan(change.cashFen)} 元、持仓 {count(change.shares)} 股，其中{' '}
                {count(change.frozen)} 股冻结。
              </p>
              <p>
                {cancel
                  ? when(cancel.at) + ' 撤回余下 ' + count(cancel.cancelled) + ' 股，持仓未变。'
                  : '恢复首任的模型版本。新任期保留此前的亏损与回撤。'}
              </p>
            </>
          ) : (
            <p>买入 1,000 股。次日卖出 400 股后按该笔模拟成交价估值，余下 600 股在交接时仍冻结。</p>
          )}
        </section>
        <section className="month-order" aria-label="原判断归属">
          <h4>
            <NotebookPen size={16} aria-hidden />
            {call.author} · 继续持有
          </h4>
          <dl>
            <div>
              <dt>判断登记</dt>
              <dd>{when(call.issued)}</dd>
            </div>
            <div>
              <dt>预计五日后高于</dt>
              <dd>{yuan(call.basisFen)} 元</dd>
            </div>
            <div>
              <dt>{short(call.due)} 收盘</dt>
              <dd>{call.finalFen === null ? '未到期' : yuan(call.finalFen) + ' 元'}</dd>
            </div>
          </dl>
          <p>
            {call.correct === null
              ? '月末尚无到期收盘价。判断仍归 ' + call.author + '，不提前评分。'
              : '到期时由 ' +
                call.ownerAtMaturity +
                ' 管理。' +
                (call.correct ? '判断正确' : '判断未命中') +
                '，归原作者 ' +
                call.author +
                '。'}
          </p>
          <p>
            {call.mergedInto
              ? '与 ' + call.mergedInto + ' 的五日窗口重叠，合并计样。'
              : '以登记日收盘价为基准，单独核对方向。'}
          </p>
        </section>
      </div>
      <section className="terms-water" aria-label="连续收盘回撤">
        <div>
          <h4>换任后延续收盘高点</h4>
          <p>
            {short(peak.date)} 收盘 {yuan(peak.navFen)} 元。{short(worst.date)} 回撤最大，较高点少{' '}
            {yuan(worst.drawdownFen)} 元。月末仍差 {yuan(last.drawdownFen)} 元。
          </p>
        </div>
        <div className="terms-bars" aria-hidden="true">
          {record.days.map(d => (
            <span key={d.day} data-active={d.term === active.term}>
              <i style={{ height: (drawdown ? (100 * d.drawdownFen) / drawdown : 0) + '%' }} />
            </span>
          ))}
          <small>{short(record.days[0]!.date)}</small>
          <small>{short(last.date)}</small>
        </div>
      </section>
      <p className="month-foot">
        本页固定使用原账户，与送达等待设置无关。时间均为上海时间。仅用于模拟核账，模型版本为虚构代号，不能据此排名或换任。
      </p>
    </section>
  )
}
