import { afterEach, describe, expect, it, vi } from 'vitest'
import { type DailyHistory, quoteSession } from '@stock/contracts'
import { QuoteReader } from '../../apps/desktop/main/quotes'
import { historyDates, percent, traces, change } from '../../apps/desktop/renderer/quotes/session'

const start = Date.parse('2026-06-25T15:59:59Z')
const equity = { kind: 'stock', symbol: '000001.SZ' } as const
const composite = { kind: 'index', symbol: '000001.SH' } as const
const date = (day: number) => Date.parse('2026-06-' + day + 'T00:00:00+08:00')
const data = {
  timestamp: [22, 23, 24, 25].map(date),
  open: [10, 10, 10, 10],
  high: [12, 12, 12, 12],
  low: [8, 8, 8, 8],
  close: [10, 10.5, 10.62, 11],
}
const tick = { ...data, close: [10.001, 10.401, 10.403, 11.125] }
async function get(doc: unknown, target: unknown = composite) {
  return new QuoteReader(async () => Response.json(doc)).history(target)
}
async function read(index: boolean) {
  const d = await get({ data: index ? tick : data }, index ? composite : equity)
  if (!d.ok) throw Error('fixture')
  return d.history
}
afterEach(() => vi.useRealTimers())

describe('指数与个股日线分开核对', () => {
  it('separates Shanghai index from Shenzhen equity and never accepts an ambiguous six digit index', async () => {
    const get = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ data }))
    const reader = new QuoteReader(get)
    for (const input of [
      null,
      {},
      '000001.SH',
      { ...composite, symbol: '000001.SZ' },
      { ...equity, symbol: '000001.SH' },
      { ...composite, symbol: '000001' },
      { ...composite, symbol: '399006.sz' },
      { ...equity, symbol: '000001' },
      { ...equity, extra: 1 },
      { ...equity, symbol: '000001.SZ&count=1' },
      { ...composite, symbol: 'constructor' },
    ]) {
      expect(await reader.history(input)).toEqual({ ok: false, issue: 'symbol' })
    }
    expect(get).not.toHaveBeenCalled()
    for (const target of [composite, equity, { ...composite, symbol: '399006.SZ' }]) {
      expect(await reader.history(target)).toMatchObject({
        ok: true,
        history: { ...target, identity: 'request-only' },
      })
      expect(get).toHaveBeenLastCalledWith(
        'https://free-api.tickflow.org/v1/klines?symbol=' +
          target.symbol +
          '&period=1d&count=250&adjust=none',
        expect.objectContaining({
          method: 'GET',
          cache: 'no-store',
          credentials: 'omit',
          redirect: 'error',
        }),
      )
    }
    expect(get).toHaveBeenCalledTimes(3)
  })
  it('refuses a conflicting market or basis, excess precision, future/duplicate days and bad bounds', async () => {
    vi.useFakeTimers({ now: start })
    const h = await read(true)
    expect(h.bars[0].last).toBe(11.125)
    expect(h.bars.map(b => b.date)).toEqual([25, 24, 23, 22].map(v => '2026-06-' + v))
    expect((await get({ data: tick }, equity)).ok).toBe(false)
    for (const patch of [
      { symbol: '000001.SZ' },
      { code: '000001' },
      { exchange: 'SH' },
      { type: 'stock' },
      { adjust: 'forward' },
      { stale: 'false' },
      { period: '1m' },
      { open: [9, 10] },
      { close: [11.1245, 10, 10, 11] },
      { high: [8, 12, 12, 12] },
      { timestamp: [21, 22, 23, 24].map(date) },
      { timestamp: [22, 23, 23, 25].map(date) },
      { timestamp: [22, 23, 24, 26].map(date) },
    ]) {
      expect(await get({ data: { ...tick, ...patch } })).toEqual({ ok: false, issue: 'format' })
    }
    expect(await get({ data: tick, symbol: equity.symbol })).toEqual({ ok: false, issue: 'format' })
    expect(
      await get({ data: { ...tick, symbol: composite.symbol }, symbol: composite.symbol }),
    ).toMatchObject({ ok: true, history: { identity: 'market-and-code' } })
    expect(
      (await new QuoteReader(async () => Response.json({ data: tick })).reference(equity.symbol)).ok,
    ).toBe(false)
  })
  it('applies the longer limit only to the explicit history route and can show one series without a baseline', async () => {
    vi.useFakeTimers({ now: start })
    const timestamp: number[] = []
    for (let t = start - 86400000; timestamp.length < 251; t -= 86400000) {
      if (quoteSession(new Date(t).toISOString().slice(0, 10))) timestamp.unshift(t)
    }
    const make = (n: number) => ({
      timestamp: timestamp.slice(-n),
      open: Array(n).fill(10),
      close: Array(n).fill(10),
      low: Array(n).fill(9),
      high: Array(n).fill(10),
    })
    expect(await get({ data: make(251) })).toEqual({ ok: false, issue: 'format' })
    expect(
      (await new QuoteReader(async () => Response.json({ data: make(31) })).reference(equity.symbol)).ok,
    ).toBe(false)
    const r = await get({ data: make(250) })
    if (!r.ok) throw Error('max')
    for (const range of ['20', '60', '120', 'all'] as const) {
      const view = historyDates(r.history, undefined, range)
      expect(view.available).toBe(250)
      expect(view.matched).toBe(range === 'all' ? 250 : Number(range))
      expect(view.days.length).toBe(view.matched)
      expect(view.days.every(d => !d.right)).toBe(true)
      expect(view.rightOnly).toBe(0)
    }
  })
  it('chooses a joint origin, excludes both current days and keeps missing and uncertain dates visible', async () => {
    vi.useFakeTimers({ now: start })
    const a = await read(false)
    vi.setSystemTime(start + 2000)
    const b = await read(true)
    b.bars.splice(2, 1)
    const result = historyDates(a, b, 'all')
    expect(result).toMatchObject({
      before: '2026-06-25',
      matched: 2,
      leftOnly: 1,
      rightOnly: 0,
      excluded: 2,
    })
    expect(result.days.map(v => v.date)).toEqual(['2026-06-22', '2026-06-23', '2026-06-24'])
    expect(result.days[1].right).toBeNull()
    expect(result.days.at(-1)?.left?.bp).toBe(620n)
    expect(result.days.at(-1)?.right?.bp).toBe(402n)
    expect(traces(result.days, 'right')).toHaveLength(2)
    expect(percent(change(20.001, 20, 1000))).toBe('+0.01%')
    expect(percent(change(19.999, 20, 1000))).toBe('−0.01%')
    const old = { ...a, bars: a.bars.map(row => ({ ...row, date: row.date.replace('2026', '2024') })) }
    expect(historyDates(old, b, 'all')).toMatchObject({ calendarUnknown: 4, available: 0, days: [] })
    for (const bad of [
      { symbol: equity.symbol },
      { source: 'unknown' },
      { kind: 'stock' },
      { requestedAt: b.receivedAt + 1 },
    ]) {
      expect(() => historyDates(a, { ...b, ...bad } as DailyHistory, 'all')).toThrow()
    }
  })
})
