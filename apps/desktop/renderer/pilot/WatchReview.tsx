import { useState } from 'react'
import { Mail, Smartphone } from 'lucide-react'
import { Segmented } from '@stock/ui'
import type { PilotStatus } from '@stock/contracts'
import { options, sample, scope, type Channel, type Scenario } from './watch'
import './watch.css'

type Props = Pick<PilotStatus, 'follow' | 'mailboxes'> & { busy: boolean }
const details = {
  normal: '假设事件前已采用本机当前设置。团队订阅和单独保留同时开启时，同一事件只投一次。',
  unsubscribe:
    '风险入队 1 秒后取消团队订阅。事件前已单独保留的渠道仍可收到风险与退出消息。试算不会改动订阅开关。',
  offline: '10:10:30 恢复连接。风险已经过期，只留历史。先核对最新退出记录，再处理仍有效的提醒。',
  restore: '风险排队后恢复到副本。旧队列停发，团队与单独保留均关闭。不会把旧回执带入新一轮。',
}
const events = [
  ['risk', '依据失效'],
  ['exit', '方案退出'],
] as const
type Event = (typeof events)[number][0]
const moments = {
  risk: ['W19.1', '10:05:00', '10:10:00'],
  exit: ['W19.2', '10:09:00', '10:14:00'],
}
function ChannelResult({
  channel,
  scenario,
  event,
  state,
}: {
  channel: Channel
  scenario: Scenario
  event: Event
  state: Props
}) {
  const result = state.busy ? null : sample(state, channel, scenario)
  const phone = channel === 'phone'
  const Icon = phone ? Smartphone : Mail
  const title = phone ? '手机' : '邮件'
  const row = result?.[event]
  const risk = event === 'risk'
  const receipt = row?.confirmed
  const withheld =
    row?.state === 'expired'
      ? '已过期，只入历史。'
      : row?.state === 'revoked'
        ? '排队后撤权，未投递。'
        : '此时未订阅，不补发。'
  return (
    <article aria-label={title + '保留范围'} className="mail-preview" data-mode={channel}>
      <div className="mail-caption">
        <Icon size={16} aria-hidden />
        <b>{title}</b>
        <span>{result ? scope[result.key] : '资格待核'}</span>
      </div>
      {!result ? (
        <p className="pilot-hint">订阅尚未核对，暂不展示。</p>
      ) : (
        <>
          {receipt ? (
            <div className="mail-copy">
              <strong>模拟 · B 队 · TEST19 · {risk ? '依据失效' : '方案退出'}</strong>
              <p>
                {risk ? '复核未通过，原方案暂停。' : '复核结束，测试标的已移出模拟方案。'}
                {!phone && (risk ? '旧依据不再适用。' : '没有模拟卖出回报。')}
                {risk ? '请查看复核记录。' : '不代表成交。'}
              </p>
              <small>测试确认 {receipt} · 未证实已读</small>
            </div>
          ) : (
            <p className="pilot-hint">{withheld}</p>
          )}
          <small>{result.orderAllowed ? '新一轮委托仍须独立确认' : '不接收委托提醒'}</small>
        </>
      )}
    </article>
  )
}

export default function WatchReview(props: Props) {
  const [scenario, setScenario] = useState<Scenario>('normal')
  const [event, setEvent] = useState<Event>('risk')
  const [id, at, end] = moments[event]
  return (
    <section aria-label="风险与退出演练" className="watch-review">
      <h4>取消 B 队关注后，还能收到什么？</h4>
      <p className="pilot-hint">独立演练 · B-WATCH / 1.0 · TEST19 · 仅按当前设置选择虚构样例</p>
      <Segmented label="保留情景" options={options} value={scenario} onChange={setScenario} />
      <p className="watch-rule">{details[scenario]}</p>
      <div className="watch-event">
        <Segmented label="保留事件" options={events} value={event} onChange={setEvent} />
        <b>
          {id} · {at} 至 {end}
        </b>
      </div>
      <div className="watch-channels" aria-live="polite">
        {(['phone', 'email'] as const).map(channel => (
          <ChannelResult
            key={channel}
            channel={channel}
            scenario={scenario}
            event={event}
            state={props}
          />
        ))}
      </div>
      <p className="pilot-hint">
        模拟日 2027-01-14 ·
        上海时间。独立于原委托，查看这两条记录不改变订阅、持仓或送达计时。仅有单独保留时，委托和更正不会投递。
      </p>
    </section>
  )
}
