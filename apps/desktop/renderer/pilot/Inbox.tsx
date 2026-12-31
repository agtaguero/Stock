import type { PilotDelivery, PilotEvent, PilotFollow } from '@stock/contracts'
import { count, channels, difference, price } from './formatting'
import type { Dispatch } from './usePilot'

const states = {
  queued: '已排队',
  accepted: '已受理',
  confirmed: '已确认送达',
  failed: '投递失败',
  unknown: '结果未知',
  expired: '已过期',
  revoked: '已撤权',
  superseded: '已被更新',
}
const outcomes = {
  accept: '模拟受理',
  confirm: '确认送达',
  fail: '模拟失败',
  unknown: '标为未知',
  retry: '重试',
}
function receiptLabel(item: PilotDelivery, action: PilotDelivery['actions'][number]) {
  if (item.state === 'unknown' && action === 'fail') return '核实投递失败'
  if (item.state === 'unknown' && action === 'confirm') return '核实已送达'
  return outcomes[action]
}
const kinds = {
  plan: '计划',
  order: '委托',
  fill: '成交',
  cancel: '撤单',
  expire: '过期',
  correct: '更正',
}

function DeliveryName({ item }: { item: PilotDelivery }) {
  return (
    <span className="pilot-delivery-name" data-state={item.state}>
      {channels[item.channel]} · {states[item.state]}
      {item.confirmedAt && ' ' + item.confirmedAt}
    </span>
  )
}

export function Receipts({ event, dispatch }: { event: PilotEvent; dispatch: Dispatch }) {
  return (
    <section className="pilot-inbox" aria-label="本轮委托回执">
      {event.deliveries.map(item => (
        <div
          key={item.channel}
          className="pilot-inbox-line"
          data-channel={item.channel}
          role="group"
          aria-label={channels[item.channel] + '投递状态'}
          tabIndex={-1}
        >
          <div>
            <DeliveryName item={item} />
            <small>尝试 {item.attempts} 次</small>
          </div>
          <p className="pilot-hint">
            {dispatch.readOnly && '当时回执 · '}
            {item.detail}
          </p>
          {!!item.actions.length && (
            <div role="group" aria-label={channels[item.channel] + '回执操作'}>
              {item.actions.map(action => (
                <button
                  type="button"
                  className={action === 'retry' ? 'button primary' : 'button'}
                  key={action}
                  aria-disabled={dispatch.disabled}
                  aria-label={channels[item.channel] + ' · ' + receiptLabel(item, action)}
                  onClick={async event => {
                    const trigger = event.currentTarget
                    const result = trigger.closest<HTMLElement>('.pilot-inbox-line')
                    if (await dispatch.send({ action, channel: item.channel })) {
                      requestAnimationFrame(() => {
                        if (!trigger.isConnected && document.activeElement === document.body)
                          result?.focus()
                      })
                    }
                  }}
                >
                  {action === 'retry' ? '仅重试' + channels[item.channel] : receiptLabel(item, action)}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
    </section>
  )
}

export function Timeline({ events }: { events: PilotEvent[] }) {
  return (
    <ol className="pilot-timeline pilot-events" aria-label="B 队模拟事件">
      {events.map(event => (
        <li key={event.id + '-' + event.version} data-kind={event.kind}>
          <div>
            <b>
              <time>{event.time}</time> {event.title}
            </b>
            <span>
              {kinds[event.kind]} · 第 {event.version} 版
            </span>
          </div>
          <p>{event.detail}</p>
          <div className="pilot-deliveries">
            {event.deliveries.map(item => (
              <DeliveryName key={item.channel} item={item} />
            ))}
          </div>
          <details>
            <summary>查看事件与投递明细</summary>
            <span>
              事件 {event.id}
              {event.original && ' · 原事件 ' + event.original}
            </span>
            <p>
              累计成交 {count(event.filledShares)} 股　已撤或失效 {count(event.cancelledShares)} 股　
              剩余 {count(event.remainingShares)} 股
              {event.averageFen !== null && '　均价 ' + price(event.averageFen) + ' 元'}
            </p>
            {event.deliveries.map(item => (
              <p key={item.channel}>
                {channels[item.channel]} · 尝试 {item.attempts} 次　{item.detail}
              </p>
            ))}
            {!event.deliveries.length && <p>本次事件没有渠道投递记录。</p>}
          </details>
        </li>
      ))}
    </ol>
  )
}

export function Delays({ follow }: { follow: PilotFollow }) {
  return (
    <section className="pilot-delays">
      <p className="pilot-hint">
        只按本轮委托首次可证实的送达时刻起算。计划与成交提醒、服务商受理和未知状态均不能代替送达。
      </p>
      {!!follow.delay.length && (
        <table className="pilot-table" aria-label="延迟后的首条合格卖一报价">
          <thead>
            <tr>
              <th scope="col">情景</th>
              <th scope="col">起算时刻</th>
              <th scope="col">报价可见</th>
              <th scope="col">卖一（元）</th>
              <th scope="col">每股差额（元）</th>
            </tr>
          </thead>
          <tbody>
            {follow.delay.map(row => (
              <tr key={row.label}>
                <th scope="row">{row.label}</th>
                <td data-title="起算">{row.start ?? '—'}</td>
                <td data-title="可见">{row.visible ?? row.status}</td>
                <td data-title="卖一（元）">{price(row.askFen)}</td>
                <td data-title="每股差额（元）">{difference(row.differenceFen)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="pilot-hint">
        只取起算后、撤销前可见且不超过限价的首条合格卖一报价。差额相对 B 队报价，不代表成交或收益。
      </p>
    </section>
  )
}
