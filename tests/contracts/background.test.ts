import { describe, expect, it } from 'vitest'
import reference from '../../docs/evidence/p2/background.json'
import {
  boundaries,
  channels,
  decide,
  evidence,
  grants,
  links,
  plans,
  periods,
  formats,
  reconnect,
  restart,
  summary,
  thresholds,
} from '../../apps/desktop/renderer/pilot/backgroundLedger'

describe('B-BG/1 independent window and channel clocks', () => {
  it('matches every handoff and retains pending as distinct from connected', () => {
    const attempts = []
    for (const plan of plans)
      for (const phone of grants)
        for (const email of grants)
          for (const visible of [true, false])
            for (const link of links) {
              const context = { plan, phone, email, visible, link }
              attempts.push({ ...context, sent: channels.map(ch => decide(context, ch) === 'sent') })
            }
    expect(attempts.length).toBe(144)
    expect(attempts).toEqual(reference.attempts)
  })
  for (const plan of plans)
    for (const delay of thresholds)
      it(plan + ' reconnect ' + delay, () => {
        const events = reconnect(plan, delay)
        expect({
          plan,
          delay,
          journal: events.map(({ message, old, delay, expired }) => ({ message, delay, expired, old })),
          handed: events
            .filter(r => r.reason === 'hand')
            .flatMap(r => channels.map(ch => [r.message, ch])),
        }).toEqual(reference.reconnect.find(r => r.plan === plan && r.delay === delay))
      })
  for (const result of reference.corrections)
    it(result.plan + ' late mail changes history only', () => {
      expect(evidence('email', 40).delivered).toBeNull()
      expect(evidence('phone', 10).known).toBeNull()
      expect(evidence('phone', 12).known).toBe(12)
      expect(evidence('phone', 40).correction).toBe('later')
      for (const time of [60, 61] as const) {
        const data = channels
          .map(channel => {
            const r = evidence(channel, time)
            return {
              channel,
              attempt: 1,
              sent: 0,
              accepted: r.accepted,
              state: r.state,
              known: r.known,
              delivered: r.delivered,
            }
          })
          .reverse()
        expect(data).toEqual(time === 60 ? result.before : result.after)
        expect(channels.filter(c => evidence(c, time).correction === 'handed')).toEqual(result.handed)
      }
    })
  it('carries each report format and consent independently', () => {
    const reports = []
    for (const period of periods)
      for (const format of formats)
        for (const permit of grants)
          for (const visible of [true, false]) {
            const context = { visible, phone: permit, email: permit, link: 'ready' } as const
            const ok = summary(context, format, true) === 'sent'
            if (format === 'detail') expect(summary(context, format, false)).not.toBe('sent')
            reports.push({
              period,
              channel: format === 'phone' ? 'phone' : 'email',
              mode: format === 'detail' ? 'detail' : 'brief',
              permit,
              visible,
              prepared: ok,
              handed: ok,
            })
          }
    expect(reports).toEqual(reference.reports)
  })
  it('keeps an unanswered attempt reserved across takeover', () => {
    expect(boundaries.map(i => restart(i).state)).toEqual([
      'none',
      'queued',
      'queued',
      'unknown',
      'unknown',
      'accepted',
      'accepted',
      'confirmed',
    ])
    expect(boundaries.filter(i => restart(i).first)).toEqual([0, 1, 2])
  })
})
