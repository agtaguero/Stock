import { describe, expect, it } from 'vitest'
import { priority } from './priority'

describe('额度预留的跨批优先级', () => {
  it('独立逐窗核对总监、持仓和三份可推迟工作', () => {
    const stats = [0, 0, 0, 0]
    for (let short = 0; short <= 12; short++)
      for (let week = 0; week <= 12; week++)
        for (let policy = 0; policy <= 3; policy++) {
          const optional = [1, 2, 1].slice(0, policy)
          let pending = 7
          const accepted: number[] = []
          const released: number[] = []
          for (const [id, cost] of [
            [11, 2],
            [13, 1],
          ]) {
            const need = pending + cost - Math.min(short, week)
            if (need > optional.reduce((x, y) => x + y, 0)) continue
            while (pending + cost > short || pending + cost > week) {
              pending -= optional.shift()!
              released.push(id)
            }
            accepted.push(id)
            pending += cost
          }
          const trial = priority(short, week, policy)
          expect(trial.received).toEqual(accepted)
          expect(trial.table.flatMap(r => (r.moved == null ? [] : [r.moved]))).toEqual(released)
          expect(trial.held).toEqual(pending)
          expect(trial.balance).toBe(Math.min(short, week) - pending)
          stats[Number(accepted.includes(11)) + Number(accepted.includes(13)) * 2]++
        }
    expect(stats).toEqual([470, 44, 52, 110])
  })
  it('复核可以获得整理让出的一格，不能把总监要求减半', () => {
    expect(priority(12, 7, 1)).toMatchObject({ fixed: [], received: [13], reclaimed: 1, held: 7 })
    expect(priority(7, 12, 3)).toMatchObject({ fixed: [], received: [11, 13], reclaimed: 3, held: 7 })
    expect(priority(12, 12, 3)).toMatchObject({
      fixed: [11, 13],
      received: [11, 13],
      reclaimed: 0,
      held: 10,
    })
    expect(priority(2, 6, 3)).toMatchObject({ received: [], balance: -5, held: 7 })
  })
  it('未列入的档位和未知余额不自动补零', () => {
    for (const x of [-1, 0.2, NaN, 13, Infinity]) {
      expect(() => priority(x, 7, 3)).toThrow()
      expect(() => priority(7, x, 2)).toThrow()
      expect(() => priority(7, 10, x)).toThrow()
    }
  })
})
