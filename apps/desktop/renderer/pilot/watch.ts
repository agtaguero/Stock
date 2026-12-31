// Select between independently verified synthetic outcomes. No commands or recipients.
import type { PilotStatus } from '@stock/contracts'
import tape from '../../../../docs/evidence/p2/watch.json'

export const options = [
  ['normal', '按当前设置'],
  ['unsubscribe', '再取消团队'],
  ['offline', '断网后恢复'],
  ['restore', '恢复副本'],
] as const
export type Scenario = (typeof options)[number][0]
export type Channel = 'phone' | 'email'
type Status = {
  mailboxes: Pick<PilotStatus['mailboxes'][number], 'channel' | 'mode' | 'state'>[]
  follow: {
    symbol: string
    subscriptions: Pick<
      PilotStatus['follow']['subscriptions'][number],
      'channel' | 'team' | 'subscribed' | 'retained'
    >[]
  }
}
type Setting = keyof typeof tape.cases.normal
export const scope = {
  both: '团队与单独保留',
  retained: '仅保留 TEST19',
  team: '仅订阅团队',
  off: '未开通',
}

export function sample(state: Status, channel: Channel, scenario: Scenario) {
  const { mailboxes, follow } = state
  if (
    tape.externalSends ||
    tape.orders ||
    tape.basis !== 'B-WATCH / 1.0' ||
    follow.symbol !== tape.symbol
  )
    return null
  const recipients = mailboxes.filter(item => item.channel === channel)
  const subscriptions = follow.subscriptions.filter(
    item => item.team === 'B' && item.channel === channel,
  )
  if (recipients.length !== 1 || subscriptions.length !== 1 || recipients[0].state === 'invalid')
    return null
  const { subscribed, retained } = subscriptions[0]
  if (
    typeof subscribed !== 'boolean' ||
    typeof retained !== 'boolean' ||
    recipients[0].mode !== (subscribed ? 'team' : retained ? 'risk-only' : 'off')
  )
    return null
  const key: Setting = subscribed ? (retained ? 'both' : 'team') : retained ? 'retained' : 'off'
  const value = tape.cases[scenario][key][channel]
  const team = subscribed && scenario !== 'restore' && scenario !== 'unsubscribe'
  const eligible = team || (retained && scenario !== 'restore')
  if (value.orderAllowed !== team) return null
  for (const event of ['risk', 'exit'] as const) {
    const row = value[event]
    const canConfirm = eligible && !(scenario === 'offline' && event === 'risk')
    if (canConfirm !== (row.state === 'confirmed') || canConfirm !== Boolean(row.confirmed)) return null
    if (row.confirmed && !/^10:[0-5]\d:[0-5]\d$/.test(row.confirmed)) return null
  }
  return { key, ...value }
}
