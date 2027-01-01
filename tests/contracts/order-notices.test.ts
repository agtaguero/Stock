import { describe, it, expect } from 'vitest'
import reference from '../../docs/evidence/p2/order-notices.json'
import { grants } from '../../apps/desktop/renderer/pilot/backgroundLedger'
import {
  type Mode,
  emailTimes,
  methods,
  minutes,
  moments,
  orders,
  phoneTimes,
  quote,
  receipts,
  resume,
  timing,
} from '../../apps/desktop/renderer/pilot/backgroundOrder'

describe('B-TEST 两路收件与原委托计时', () => {
  it('本机手机与邮件五组逐项对应，包括拒绝、断流、重试和晚到的证明', () => {
    for (const item of reference.paths) {
      const mode = item.name as Mode
      const { stamps, deliveries } = receipts(mode, 10, 40)
      expect(deliveries).toEqual([item.phone, item.email])
      expect([...orders(mode, 'email', stamps), ...orders(mode, 'phone', stamps)]).toEqual(item.orders)
      for (const [i, method] of (['phone', 'email', 'both'] as const).entries()) {
        const quotes =
          mode === 'refused'
            ? []
            : [0, ...minutes].map(n => {
                const v = quote(stamps, method, n)
                return [v.start, v.at, v.price, v.label]
              })
        expect(quotes).toEqual(item.comparisons[i])
      }
    }
  })
  it('按两路凭证、三种选择与四种等待逐项检查同秒排除与候选', () => {
    let comparisons = 0
    const counts: Record<string, number> = {}
    for (const p of phoneTimes)
      for (const m of emailTimes) {
        const stamps = timing('custom', p, m)
        for (const method of methods)
          for (const n of minutes) {
            const row = quote(stamps, method, n)
            const t = Math.min(
              method === 'email' || p === 'none' ? Infinity : Math.max(10 + n * 60, p),
              method === 'phone' || m === 'none' ? Infinity : Math.max(40 + n * 60, m),
            )
            const next = [75, 311, 911].findIndex(i => i > t)
            expect(row.start).toEqual(isFinite(t) ? t : null)
            expect(row.at).toEqual([75, 311, 911][next] ?? null)
            expect(row.price).toEqual([2045, 2036, 2048][next] ?? null)
            counts[row.label] = (counts[row.label] ?? 0) + 1
            comparisons++
          }
      }
    expect({ comparisons, counts }).toEqual(reference.quotes)
    expect(quote(timing('late', 10, 40), 'both', 1).via).toEqual(['phone', 'email'])
    expect(() => timing('custom', 40, 10)).toThrow()
  })
  it('核对首次重连时的授权与风险两种结果，首笔和合并相隔三秒', () => {
    let cases = 0
    const dispatches: Record<string, number> = {}
    for (const cap of [1300, 1400] as const)
      for (const p of grants)
        for (const e of grants)
          for (const [i, time] of moments.entries()) {
            const a = resume(cap, time, p, e)
            const stage = [
              'B1-P1',
              'B1-P1',
              'B1-O1',
              'B1-O1',
              null,
              null,
              'B1-F2',
              'B1-F2',
              'B1-C1',
              'B1-C1',
              null,
              null,
            ][i]
            const wanted = cap === 1400 || time < 0 ? stage : time === 5160 ? null : 'B1-R1'
            expect(a.phone).toBe(p === 'continue' ? wanted : null)
            expect(a.email).toBe(e === 'continue' ? wanted : null)
            for (const name of [a.phone, a.email])
              if (name) dispatches[name] = (dispatches[name] ?? 0) + 1
            cases++
          }
    expect({ cases, dispatches }).toEqual(reference.connection)
  })
})
