import { describe, expect, it } from 'vitest'
import { sample, options } from './watch'

const normal = {
  follow: {
    symbol: 'TEST19',
    subscriptions: [
      { team: 'B' as const, channel: 'email' as const, subscribed: false, retained: true },
    ],
  },
  mailboxes: [{ channel: 'email' as const, mode: 'risk-only' as const, state: 'inactive' as const }],
}
describe('保留风险与退出的测试回执', () => {
  it('单独保留不向团队委托开放，副本恢复停发，断网只看仍有效的退出', () => {
    const row = sample(normal, 'email', 'unsubscribe')
    expect(row).toMatchObject({
      orderAllowed: false,
      risk: { confirmed: '10:05:42' },
      exit: { confirmed: '10:09:40' },
    })
    expect(sample(normal, 'email', 'offline')).toMatchObject({
      risk: { state: 'expired', confirmed: null },
      exit: { confirmed: '10:11:10' },
    })
    expect(sample(normal, 'email', 'restore')).toMatchObject({
      risk: { state: 'revoked', confirmed: null },
      exit: { state: 'inactive', confirmed: null },
    })
  })
  it('不从另一渠道、已停用的历史视图、重复或不一致的状态推定权限', () => {
    for (const [id] of options) {
      expect(sample(normal, 'phone', id)).toBeNull()
      const settings = normal.follow.subscriptions[0]
      const box = normal.mailboxes[0]
      for (const bad of [
        { ...normal, mailboxes: [] },
        { ...normal, mailboxes: [box, box] },
        { ...normal, mailboxes: [{ ...box, mode: 'team' as const }] },
        { ...normal, mailboxes: [{ ...box, state: 'invalid' as const }] },
        { ...normal, follow: { symbol: 'TEST19', subscriptions: [settings, settings] } },
        { ...normal, follow: { symbol: 'TEST20', subscriptions: [settings] } },
        {
          ...normal,
          follow: { symbol: 'TEST19', subscriptions: [{ ...settings, team: 'C' as const }] },
        },
      ])
        expect(sample(bad, 'email', id)).toBeNull()
    }
  })
})
