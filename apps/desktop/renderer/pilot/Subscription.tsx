import { useState } from 'react'
import { BellOff, Mail, Smartphone } from 'lucide-react'
import { Sheet } from '@stock/ui'
import type { PilotFollow, PilotPreference, PilotTeamId } from '@stock/contracts'
import { channels } from './formatting'
import type { Dispatch } from './usePilot'

const owners: Record<PilotTeamId, string> = {
  A: 'A 队',
  B: 'B 队',
  C: 'C 队',
  D: 'D 队',
  main: '主模拟组合',
}

function Toggle({
  item,
  dispatch,
  symbol,
}: {
  item: PilotPreference
  dispatch: Dispatch
  symbol: string
}) {
  const { team, channel, subscribed, retained, actions } = item
  const name = owners[team] + ' · ' + channels[channel]
  const access = subscribed ? 'unsubscribe' : 'subscribe'
  const risk = retained ? 'forget' : 'retain'
  const Icon = channel === 'phone' ? Smartphone : Mail
  return (
    <div className="pilot-preference" data-channel={channel}>
      <button
        role="switch"
        type="button"
        aria-label={name + '订阅'}
        aria-checked={subscribed}
        aria-disabled={dispatch.disabled || !actions.includes(access)}
        onClick={() => actions.includes(access) && dispatch.send({ action: access, team, channel })}
      >
        <Icon size={17} aria-hidden />
        <b>{channels[channel]}</b>
        <small>{subscribed ? '已订阅' : '未订阅'}</small>
        <i aria-hidden />
      </button>
      {(actions.includes(risk) || retained || dispatch.readOnly) && (
        <button
          type="button"
          aria-label={name + '保留' + symbol + '风险和退出提醒'}
          role="checkbox"
          aria-checked={retained}
          aria-disabled={dispatch.disabled || !actions.includes(risk)}
          onClick={() => actions.includes(risk) && dispatch.send({ action: risk, team, channel })}
        >
          <span aria-hidden>{retained ? '✓' : ''}</span>
          保留 {symbol} 风险和退出提醒
        </button>
      )}
      {!subscribed && retained && (
        <p className="pilot-hint">已取消团队订阅，仍保留此标的的风险和退出提醒。</p>
      )}
    </div>
  )
}

export function Subscription({
  follow,
  dispatch,
  onlyB = false,
}: {
  follow: PilotFollow
  dispatch: Dispatch
  onlyB?: boolean
}) {
  const [choice, choose] = useState<PilotTeamId>('B')
  const owner = onlyB ? 'B' : choice
  const [confirm, ask] = useState(false)
  const { subscriptions, actions } = follow
  const stop = actions.includes('stop_all')
  return (
    <section className="pilot-subscriptions" aria-label="测试订阅">
      <div className="pilot-owner">
        <h4>测试订阅</h4>
        <select
          aria-label="关注对象"
          disabled={onlyB}
          value={owner}
          onChange={e => choose(e.target.value as PilotTeamId)}
        >
          {(Object.keys(owners) as PilotTeamId[]).map(id => (
            <option key={id} value={id}>
              {owners[id]}
            </option>
          ))}
        </select>
      </div>
      <p className="pilot-hint">只投递到本机测试收件箱。每个团队、主模拟组合和渠道各自保存。</p>
      {subscriptions
        .filter(item => item.team === owner)
        .map(item => (
          <Toggle key={item.channel} item={item} dispatch={dispatch} symbol={follow.symbol} />
        ))}
      {owner !== 'B' && (
        <button type="button" className="link" onClick={() => choose('B')}>
          回到 B 队设置
        </button>
      )}
      <div className="pilot-preference-actions">
        <details className="pilot-all">
          <summary>查看全部订阅</summary>
          <table className="pilot-table" aria-label="全部演练订阅">
            <thead>
              <tr>
                <th>关注对象</th>
                <th>手机</th>
                <th>邮件</th>
              </tr>
            </thead>
            <tbody>
              {(Object.keys(owners) as PilotTeamId[]).map(id => (
                <tr key={id}>
                  <th scope="row">{owners[id]}</th>
                  {(['phone', 'email'] as const).map(channel => {
                    const item = subscriptions.find(p => p.team === id && p.channel === channel)
                    return (
                      <td key={channel}>
                        {!item ? '—' : item.subscribed ? '已订阅' : '未订阅'}
                        {item?.retained && <small>保留风险与退出</small>}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </details>
        {!dispatch.readOnly && (
          <button
            type="button"
            className="link pilot-stop"
            disabled={!stop}
            aria-disabled={!stop || dispatch.disabled}
            onClick={() => !dispatch.disabled && ask(true)}
          >
            <BellOff size={14} aria-hidden /> 全部停用
          </button>
        )}
      </div>
      {confirm && (
        <Sheet
          title="停用全部测试订阅？"
          onClose={() => ask(false)}
          actions={
            <>
              <button className="button" data-first onClick={() => ask(false)}>
                取消
              </button>
              <button
                className="button primary"
                disabled={dispatch.disabled || !stop}
                onClick={() => {
                  ask(false)
                  dispatch.send({ action: 'stop_all' })
                }}
              >
                确认全部停用
              </button>
            </>
          }
        >
          <p>将停用所有团队与主模拟组合的手机和邮件测试订阅，包括单独保留的风险和退出提醒。</p>
        </Sheet>
      )}
    </section>
  )
}
