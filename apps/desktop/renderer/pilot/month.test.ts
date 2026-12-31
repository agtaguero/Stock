import { describe, expect, it } from 'vitest'
import { clock, initial, month, research, source, waits, yuan } from './month'

describe('只读模拟月报', () => {
  it('两份模拟委托与未通过的 B 队研究彼此独立', () => {
    expect(source).toBe('SIM-RULES / M1')
    expect(research).toMatchObject({
      sessions: 20,
      steps: 100,
      strict: 11,
      sealed: 12,
      absent: 3,
      pending: 1,
      quotaPaused: 2,
      orders: 0,
      realSessions: 0,
      externalRequests: 0,
      spentFen: 0,
    })
    expect(waits.map(([k]) => Number(k))).toEqual([0, 1, 5, 15, 30])
    expect(initial).toBe(10000000)
  })

  it.each(waits)('账户 %s 分钟只用当时已确认的同版回执和有效时段', key => {
    const { buy, sell } = month(key)
    const wait = Number(key) * 60
    expect(buy).toMatchObject({
      version: 'M9.1',
      earliest: { channel: 'phone', sec: 10 },
      start: wait ? 10 + wait : 0,
      print: 75,
      until: 1500,
    })
    expect(buy.attempts).toContainEqual({ channel: 'email', number: 1, state: 'failed', at: null })
    expect(buy.attempts).toContainEqual({ channel: 'email', number: 2, state: 'confirmed', at: 40 })
    expect(sell).toMatchObject({
      version: 'M10.1',
      earliest: { channel: 'email', sec: 40 },
      start: wait ? 40 + wait : 0,
      print: 75,
      until: 1500,
    })
    expect(sell.attempts).toContainEqual({ channel: 'phone', number: 1, state: 'unknown', at: null })
    expect(clock(sell.print)).toBe('09:31:15')
    expect(clock(buy.until)).toBe('09:55:00')
    if (wait <= 60) {
      expect(buy).toMatchObject({
        filled: 1000,
        price: 1000,
        cost: 510,
        cancelled: 0,
        status: 'complete',
      })
    } else {
      expect(buy).toMatchObject({
        filled: 0,
        price: null,
        cost: 0,
        cancelled: wait === 1800 ? 0 : 1000,
        status: wait === 1800 ? 'expired' : 'unfilled',
      })
    }
    if (!wait) {
      expect(sell).toMatchObject({
        filled: 400,
        price: 1050,
        cost: 714,
        cancelled: 600,
        frozen: 600,
        status: 'partial',
      })
    } else if (wait === 60) {
      expect(clock(buy.start)).toBe('09:31:10')
      expect(clock(sell.start)).toBe('09:31:40')
      // At the print the one-minute order has yet to start. Only at release
      // can the reader see that all 1,000 shares were cancelled.
      expect(sell).toMatchObject({
        filled: 0,
        price: null,
        cost: 0,
        cancelled: 1000,
        frozen: 0,
        status: 'unfilled',
      })
    } else {
      expect(sell).toMatchObject({ filled: 0, cancelled: 0, cost: 0, frozen: 0, status: 'no_position' })
    }
  })

  it.each(waits)('以手算现金流逐日复核 %s 分钟账户，含交易费用、可卖数量和收盘估值', key => {
    const { days } = month(key)
    expect(days).toHaveLength(20)
    expect(days[0]!.date).toBe('2027-01-04')
    expect(days.at(-1)!.date).toBe('2027-01-29')
    const prices = [1020, 1040, 1036, 1022, 1041, 1018, 1003, 998, 1010, 1016, 1033, 1040]
    for (const [index, row] of days.entries()) {
      const day = index + 1
      const price = prices[day - 9] ?? null
      expect(row.day).toBe(day)
      expect(row.price).toBe(price)
      const balance = (buy: boolean, sell: boolean) => {
        const cost = (buy ? 510 : 0) + (sell ? 714 : 0)
        const cash = initial - cost - (buy ? 1000 * 1000 : 0) + (sell ? 400 * 1050 : 0)
        const shares = (buy ? 1000 : 0) - (sell ? 400 : 0)
        const net = cash + shares * (price ?? 0)
        return { cash, shares, sellable: day >= 10 ? shares : 0, cost, net }
      }
      const base = balance(day >= 9, day >= 10)
      const current = balance(day >= 9 && Number(key) <= 1, day >= 10 && key === '0')
      expect(row).toMatchObject({ base, current, delta: current.net - base.net })
      expect(row.current.net - initial).toBeGreaterThanOrEqual(-10000)
      expect(row.current.net - initial).toBeLessThanOrEqual(50000)
    }
    expect(yuan(days.at(-1)!.delta, true)).toBe(
      key === '0' ? '0.00' : key === '1' ? '−32.86' : '−427.76',
    )
    expect(yuan(days[15]!.current.net)).toBe(
      key === '0' ? '100,175.76' : key === '1' ? '99,974.90' : '100,000.00',
    )
  })
})
