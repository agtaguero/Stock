import { useState } from 'react'
import { Segmented } from '@stock/ui'
import { Mail as MailIcon, Smartphone } from 'lucide-react'
import { clock } from './month'
import { mailSteps, phoneSteps, tick, trial, type Mail, type Phone } from './printTiming'

const route = (value: string) => (value === 'phone' ? '手机' : '邮件')
export function PrintReview() {
  const [phone, setPhone] = useState<Phone>('75')
  const [mail, setMail] = useState<Mail>('absent')
  const { cells, gates, start, before, sources } = trial(phone, mail)
  const label = sources.map(s => route(s.channel)).join('、')
  return (
    <details className="print-review">
      <summary>同秒获证，赶得上这一笔吗？</summary>
      <p>
        独立试算 · 等 1 分钟。把手机获证时间挪动一秒，再试加上邮件。两天分别试算，卖出时假定已有 1,000
        股可卖。上方月报保持原样。
      </p>
      <div className="print-options">
        <div>
          <b>
            <Smartphone size={15} aria-hidden />
            手机何时获证
          </b>
          <Segmented label="手机获证相对逐笔" value={phone} options={phoneSteps} onChange={setPhone} />
        </div>
        <div>
          <b>
            <MailIcon size={15} aria-hidden />
            邮件送达情况
          </b>
          <Segmented label="邮件送达情况" value={mail} options={mailSteps} onChange={setMail} />
        </div>
      </div>
      <div className="print-ledger">
        {['phone', 'email'].map(channel => {
          const proof = cells.find(c => c.channel === channel)
          const gate = gates.find(g => g.channel === channel)
          const winner = sources.some(s => s.channel === channel)
          return (
            <div key={channel} data-ready={winner}>
              <b>
                {route(channel)}
                {winner
                  ? sources.length > 1
                    ? ' · 同时就绪'
                    : gates.length > 1
                      ? ' · 先就绪'
                      : ' · 采用'
                  : ''}
              </b>
              {proof ? (
                <>
                  <span>
                    送达 <strong>{clock(proof.delivered)}</strong>
                  </span>
                  <span>
                    等满 <strong>{clock(proof.delivered + 60)}</strong>
                  </span>
                  <span>
                    获证 <strong>{clock(proof.known)}</strong>
                  </span>
                  <b>{gate ? clock(gate.ready) + ' 就绪' : '逐笔后获证'}</b>
                </>
              ) : (
                <span className="print-empty">仅已受理，未证实送达</span>
              )}
            </div>
          )
        })}
      </div>
      <div className="print-result" role="status">
        <div>
          <b>{start == null ? '截至逐笔尚无凭证' : label + ' ' + clock(start) + ' 就绪'}</b>
          <span>
            {start == null
              ? '事后凭证不能补成交'
              : start === tick
                ? '和逐笔同秒，不能使用'
                : (before ? '早 ' : '晚 ') + Math.abs(start - tick) + ' 秒'}{' '}
            · 逐笔 {clock(tick)}
          </span>
        </div>
        <div>
          模拟买入 <b>{before ? '1,000' : '0'} 股</b>
        </div>
        <div>
          模拟卖出 <b>{before ? '400' : '0'} 股</b>
        </div>
      </div>
      <p>
        每路先等够时间并取得证明，再比较两路。只能用就绪之后的逐笔。同秒不推测先后。这里每个交易日只有一笔虚构记录。
      </p>
    </details>
  )
}
