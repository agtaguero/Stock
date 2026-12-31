import { describe, expect, it, vi } from 'vitest'
import { readGroup, QuoteReader } from '../../apps/desktop/main/quotes'
import { checkSnapshot, move, selection } from '../../apps/desktop/renderer/quotes/group'
import { quoteSession } from '@stock/contracts'
const now = Date.parse('2026-06-25T08:45:00Z')
const timing = { requestedAt: now - 120, clock: () => now + 5 }
const symbols = ['600321.SH', '300123.SZ']
const bar = {
  symbol: 'sh600321',
  date: '2026-06-25',
  open: 13.7,
  last: 14.02,
  low: 13,
  high: 15,
  note: 'discard',
}
const other = { ...bar, symbol: 'sz300123', last: 13.2 }
const packet = {
  ok: true,
  endpoint: 'quote',
  data: [other, bar, { ...bar, date: '2026-06-24', last: 13.98 }, { ...other, date: '2026-06-23' }],
}
function good() {
  const r = readGroup(packet, symbols, now, timing)
  if (!r.ok) throw Error('test fixture')
  return r.group
}
describe('one manual group request', () => {
  it('binds interleaved bars by exact market and code, never by position or disclosed extras', () => {
    const group = good()
    expect(group).toMatchObject({
      requestedAt: now - 120,
      receivedAt: now,
      checkedAt: now + 5,
      rows: symbols.map(symbol => ({
        symbol,
        quote: {
          symbol,
          evidence: {
            groupSize: 2,
            checkedAt: now + 5,
            identity: 'market-and-code',
            status: 'unknown',
            eventAt: null,
          },
        },
      })),
    })
    expect(JSON.stringify(group)).not.toContain('discard')
    expect(group.rows.map(r => r.quote!.bars.map(b => b.last))).toEqual([
      [14.02, 13.98],
      [13.2, 13.2],
    ])
    expect(group.rows.map(r => move(r.quote!))).toEqual([0.04, null])
    expect(
      readGroup(
        { ...packet, data: [other], stale: true, degraded: true, stale_age_s: 13, retry_after_s: 6 },
        symbols,
        now,
        timing,
      ),
    ).toMatchObject({
      ok: true,
      retryAt: now + 6000,
      group: {
        rows: [
          { symbol: symbols[0], quote: null },
          { symbol: symbols[1], quote: { stale: true, degraded: true, cacheSeconds: 13 } },
        ],
      },
    })
  })
  it('fails closed on mixed identities, price bases, row errors and ambiguous envelopes', () => {
    for (const patch of [
      { symbol: undefined },
      { symbol: '600321' },
      { symbol: 'SH600321' },
      { symbol: 'sh600000' },
      { symbol: 'sz600321' },
      { code: '600001' },
      { exchange: 'SZ' },
      { market: 'SH' },
      { period: '5m' },
      { adjustment: 'qfq' },
      { stale: true },
      { degraded: false },
      { last: 14.001 },
      { last: 16 },
      { high: 0 },
      { date: '2026-06-26' },
      { date: '2026-06-20' },
    ])
      expect(
        readGroup({ ...packet, data: [other, { ...bar, ...patch }] }, symbols, now, timing),
      ).toEqual({ ok: false, issue: 'format' })
    for (const patch of [
      { symbol: null },
      { partial: true },
      { code: 'sh600321' },
      { endpoint: 'kline' },
      { adjust: 'none' },
      { period: 'tick' },
      { stale: 1 },
      { errors: [] },
      { data: null },
      { data: [bar, other, bar] },
      { data: [bar, null] },
      { data: [...packet.data].reverse() },
      { data: Array(61).fill(bar) },
    ])
      expect(readGroup({ ...packet, ...patch }, symbols, now, timing)).toEqual({
        ok: false,
        issue: 'format',
      })
    expect(readGroup({ ...packet, data: [] }, symbols, now, timing)).toMatchObject({
      ok: false,
      issue: 'empty',
    })
    expect(readGroup({ ...packet, ok: false, retry_after_s: 9 }, symbols, now, timing)).toEqual({
      ok: false,
      issue: 'upstream',
      retryAt: now + 9000,
    })
    for (const t of [
      { ...timing, clock: () => now - 1 },
      { ...timing, requestedAt: now + 1 },
    ])
      expect(readGroup(packet, symbols, now, t)).toEqual({ ok: false, issue: 'clock' })
  })
  it('checks the per-stock and total limits even if one symbol is missing', () => {
    const days = []
    for (let at = now; days.length < 31; at -= 86400000) {
      const day = new Date(at).toISOString().slice(0, 10)
      if (quoteSession(day)) days.push(day)
    }
    const all = [...symbols, '600333.SH', '000333.SZ', '300456.SZ']
    const same = days.map(date => ({ ...bar, date }))
    const full = same
      .slice(0, 30)
      .flatMap(b => all.map(s => ({ ...b, symbol: s.slice(-2).toLowerCase() + s.slice(0, 6) })))
    expect(readGroup({ ...packet, data: full }, all, now, timing).ok).toBe(true)
    expect(readGroup({ ...packet, data: same }, all, now, timing)).toEqual({
      ok: false,
      issue: 'format',
    })
  })
  it('validates codes locally, with no truncation, alias duplicates or order changes', () => {
    expect(selection('平安银行， 600321; sz300123\n600333、300456')).toEqual({
      codes: ['000001.SZ', ...symbols, '600333.SH', '300456.SZ'],
      error: '',
    })
    for (const input of [
      '600321 sh600321',
      '300123.SH',
      '123',
      '600000/',
      ' '.repeat(181),
      '平安银行 000001',
      '600001 600002 600003 600004 600005 600006',
    ])
      expect(selection(input).error).not.toBe('')
  })
  it('prevents group results going backwards relative to individual freshness and times', () => {
    const old = good(),
      fresh = { ...good(), requestedAt: now + 8, receivedAt: now + 15, checkedAt: now + 16 }
    for (const row of fresh.rows) {
      row.quote!.receivedAt = now + 15
      row.quote!.evidence.checkedAt = now + 16
    }
    expect(checkSnapshot(fresh, symbols, old, [])).toBe('')
    expect(checkSnapshot(old, symbols, undefined, [fresh.rows[0].quote!])).toContain('时钟')
    expect(checkSnapshot(fresh, [...symbols].reverse(), old, [])).toContain('不符')
    fresh.rows[0].quote!.degraded = true
    expect(checkSnapshot(fresh, symbols, undefined, [old.rows[0].quote!])).toContain('质量')
    fresh.rows[0].quote!.degraded = false
    fresh.rows[0].quote!.bars.shift()
    expect(checkSnapshot(fresh, symbols, old, [])).toContain('日期')
  })
  it('limits IPC to one batch with no fallback and shares one budget with other tools', async () => {
    const get = vi.fn(async (_url: string, _init: RequestInit) => Response.json(packet))
    const reader = new QuoteReader(get)
    for (const bad of [
      null,
      '600321,300123',
      [],
      ['600321'],
      ['600321', 'sh600321'],
      [...symbols, null],
      [...symbols, '300123?key=a'],
      [...symbols, '300111', '300222', '300333', '300444'],
      Array(2),
    ]) {
      expect(await reader.group(bad)).toEqual({ ok: false, issue: 'symbol' })
    }
    expect(get).not.toHaveBeenCalled()
    expect((await reader.group(['600321', 'SZ300123'])).ok).toBe(true)
    expect(get).toHaveBeenCalledWith(
      'https://api.ashareapi.com/v1/quote?code=sh600321,sz300123',
      expect.objectContaining({
        method: 'GET',
        redirect: 'error',
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      }),
    )
    for (let i = 1; i < 5; i++) await reader.get('600321')
    expect(await reader.group(symbols)).toMatchObject({ ok: false, issue: 'limit' })
    expect(get).toHaveBeenCalledTimes(5)
  })
})
