import { describe, expect, it } from 'vitest'
import { messages } from '../../main/protocol'
import { checkCopy, checkHistorical, checkReply, commandFor, type PilotIntent } from './commands'
import { difference, points, price, rate, recordedAt, stamp } from './formatting'

const current = { database: '1'.repeat(32), scope: '2'.repeat(32), revision: 7 }

describe('本机演练命令', () => {
  it('只携带本机资料库、恢复副本、修订和所选操作所需参数，每次有独立操作号', () => {
    const sample = [
      { action: 'run', provider: 'qwen', scenario: 'timeout' },
      { action: 'subscribe', team: 'B', channel: 'phone' },
      { action: 'forget', team: 'main', channel: 'email' },
      { action: 'retry', channel: 'email' },
      { action: 'stop_all' },
    ] satisfies PilotIntent[]
    const ids = new Set<string>()
    for (const intent of sample) {
      const command = commandFor(current, intent)
      const { operation, ...parameters } = command
      expect(parameters).toStrictEqual({ ...current, ...intent })
      expect(messages.pilotCommand.parse(command)).toEqual(command)
      expect(ids.has(operation)).toBe(false)
      ids.add(operation)
    }
  })

  it('IPC 拒绝额外目的地、模拟结果、越权字段及不完整命令', () => {
    const run = commandFor(current, { action: 'run', provider: 'openai', scenario: 'normal' })
    const phone = commandFor(current, { action: 'subscribe', team: 'B', channel: 'phone' })
    for (const invalid of [
      { ...run, scope: undefined },
      { ...run, scope: '123' },
      { ...run, scenario: undefined },
      { ...run, scenario: 'live' },
      { ...run, permissions: { send: true } },
      { ...run, price: 21 },
      { ...phone, recipient: 'example.invalid' },
      { ...phone, channel: 'sms' },
      { ...phone, team: undefined },
      { ...phone, action: 'retry' },
      { ...phone, action: 'play' },
    ])
      expect(messages.pilotCommand.safeParse(invalid).success).toBe(false)
    for (const revision of [0, -1, 1.5, '2', NaN]) {
      expect(messages.pilotAt.safeParse(revision).success).toBe(false)
      expect(messages.pilotArchive.safeParse(revision).success).toBe(false)
    }
    expect(messages.pilotArchive.safeParse(undefined).success).toBe(true)
  })

  it('只读刷新容许相同修订，写入和返回当前须达到最新已知修订', () => {
    expect(() => checkReply(null, current)).not.toThrow()
    expect(() => checkReply(current, current)).not.toThrow()
    expect(() => checkReply(current, { ...current, revision: 6 })).toThrow('较早')
    expect(() => checkReply(current, current, 8)).toThrow('较早')
    expect(() => checkReply(current, { ...current, revision: 9 }, 8)).not.toThrow()
  })

  it('即使修订相同，更换资料库或从备份恢复后也拒绝混读和沿用写权限', () => {
    for (const replacement of [
      { ...current, database: '3'.repeat(32) },
      { ...current, scope: '4'.repeat(32) },
    ]) {
      expect(() => checkCopy(current, replacement)).toThrow('切换或恢复')
      expect(() => checkReply(current, replacement)).toThrow('切换或恢复')
      expect(() =>
        checkHistorical(current, 7, {
          ...replacement,
          follow: { actions: [], subscriptions: [], timeline: [] },
        }),
      ).toThrow('切换或恢复')
    }
  })

  it('历史必须精确命中该修订，分页、订阅和回执各层都不能携带写操作', () => {
    const archived = {
      ...current,
      revision: 3,
      follow: { actions: [], subscriptions: [], timeline: [] },
    }
    expect(() => checkHistorical(current, 3, archived)).not.toThrow()
    expect(() => checkHistorical(current, 4, archived)).toThrow('记录已变更')
    expect(() =>
      checkHistorical(current, 3, { ...archived, follow: { ...archived.follow, actions: ['play'] } }),
    ).toThrow('未锁定')
    expect(() =>
      checkHistorical(current, 3, {
        ...archived,
        follow: {
          ...archived.follow,
          subscriptions: [
            { team: 'B', channel: 'email', subscribed: false, retained: false, actions: ['subscribe'] },
          ],
        },
      }),
    ).toThrow('未锁定')
    expect(() =>
      checkHistorical(current, 3, {
        ...archived,
        follow: {
          ...archived.follow,
          timeline: [
            {
              id: 'e',
              original: null,
              version: 1,
              kind: 'order',
              time: '09:30:00',
              title: '测试',
              detail: '',
              filledShares: 0,
              cancelledShares: 0,
              remainingShares: 1400,
              averageFen: null,
              deliveries: [
                {
                  channel: 'phone',
                  eventId: 'e',
                  version: 1,
                  state: 'failed',
                  attempts: 1,
                  confirmedAt: null,
                  detail: '',
                  actions: ['retry'],
                },
              ],
            },
          ],
        },
      }),
    ).toThrow('未锁定')
  })
})

it('区分零值与缺报价，收益、基点差额和上海时间按原单位展示', () => {
  expect([price(null), price(0), price(2044)]).toEqual(['—', '0.00', '20.44'])
  expect([difference(null), difference(-4), difference(5), difference(0)]).toEqual([
    '—',
    '−0.04',
    '+0.05',
    '0.00',
  ])
  expect([rate(420), rate(-100), points(-80), points(1)]).toEqual(['4.20%', '−1.00%', '−0.80', '+0.01'])
  expect(stamp('2026-12-28T16:20:00+08:00')).toBe('2026-12-28 16:20:00')
  expect(recordedAt('2026-12-31T16:07:39Z')).toBe('2027-01-01 00:07:39')
})
