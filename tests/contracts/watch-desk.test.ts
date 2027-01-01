import { describe, expect, it } from 'vitest'
import { readGroup, readQuote } from '../../apps/desktop/main/quotes'
import { acceptPage, pages, type Board } from '../../apps/desktop/renderer/quotes/watchDesk'
import type { QuoteGroup, GroupReply, QuoteReply } from '@stock/contracts'

const symbols = [
  '600321.SH',
  '300123.SZ',
  '600003.SH',
  '000001.SZ',
  '601001.SH',
  '000777.SZ',
  '600667.SH',
  '300750.SZ',
  '600519.SH',
  '002032.SZ',
  '600095.SH',
  '600033.SH',
]
const moment = Date.parse('2027-01-01T12:30:00+08:00')
const codes = symbols.slice(0, 2)
const day = '2026-12-31'
function bar(symbol: string, date = day) {
  return {
    symbol: symbol.slice(-2).toLowerCase() + symbol.slice(0, 6),
    date,
    last: 11.55,
    open: 11,
    low: 9,
    high: 15,
  }
}
function one(at = moment, date = day, stale = false) {
  const reply = readQuote(
    { ok: true, endpoint: 'quote', data: [bar(codes[0], date)], stale },
    codes[0],
    at + 50,
    { requestedAt: at, clock: () => at + 53 },
  )
  if (!reply.ok) throw Error(reply.issue)
  return reply
}
function many(at = moment, left: string | null = day, stale = false) {
  const data = [bar(codes[1]), ...(left ? [bar(codes[0], left)] : [])]
  const reply = readGroup({ ok: true, endpoint: 'quote', data, stale }, codes, at + 50, {
    requestedAt: at,
    clock: () => at + 53,
  })
  if (!reply.ok) throw Error(reply.issue)
  return reply
}
function approve(pins: string[], data: QuoteReply | GroupReply, previous?: Board) {
  const result = acceptPage(pins, data, previous)
  if (!result.accepted) throw Error(result.reason)
  return result.value
}
describe('account-free watch pages', () => {
  it.each(Array.from({ length: 13 }, (_, i) => i))(
    'pages preserve the first %i names exactly once',
    n => {
      const names = symbols.slice(0, n)
      const result = pages(names)
      expect(result.flat()).toEqual(names)
      expect(result).toHaveLength(Math.ceil(n / 5))
      expect(result.every(group => group.length >= 1 && group.length <= 5)).toBe(true)
    },
  )
  it.each([
    ['600321'],
    ['sh600321'],
    ['600321.SZ'],
    ['DEMO01'],
    ['000001.SH'],
    ['600321.SH', '600321.SH'],
    [...symbols, '600008.SH'],
  ])('rejects a noncanonical or duplicate selection %s', (...list) => {
    expect(pages(list)).toEqual([])
  })
  it('allows one single or exactly one batch reply in page order', () => {
    expect(approve([codes[0]], one()).page.rows[0].quote?.evidence.groupSize).toBeUndefined()
    const group = approve(codes, many())
    expect(group.page.rows.map(r => r.symbol)).toEqual(codes)
    expect(acceptPage(codes, one()).accepted).toBe(false)
    expect(acceptPage([codes[0]], many()).accepted).toBe(false)
    expect(acceptPage([...codes].reverse(), many()).accepted).toBe(false)
    expect(acceptPage([codes[1]], one()).accepted).toBe(false)
    expect(acceptPage([codes[0]], one(), group).accepted).toBe(false)
    expect(acceptPage([], many()).accepted).toBe(false)
    expect(acceptPage(['DEMO01'], one()).accepted).toBe(false)
  })
  it('cannot put a price back after a missing response using older or lower-quality data', () => {
    const first = approve(codes, many())
    expect(first.refresh).toBeUndefined()
    const next = approve(codes, many(moment + 53, null), first)
    expect(next.page.rows[0].quote).toBeNull()
    expect(next.history.get(codes[0])).toEqual({ date: day, clean: true })
    expect(next.page.rows[1].quote?.symbol).toBe(codes[1])
    expect(first.page.rows[0].quote?.bars[0].last).toBe(11.55)
    for (const item of [
      many(moment + 106, '2026-12-30'),
      many(moment + 106, day, true),
      many(moment + 105),
    ]) {
      expect(acceptPage(codes, item, next).accepted).toBe(false)
    }
    const olderOnly = next.refresh!.rows[0]
    expect(olderOnly.availability).toBe('onlyOlder')
    expect(olderOnly.shared).toEqual([])
    expect(JSON.stringify(olderOnly)).not.toContain('11.55')
    const again = approve(codes, many(moment + 106, null), next)
    expect(again.refresh!.rows[0].availability).toBe('neither')
    const restored = approve(codes, many(moment + 159), again)
    expect(restored.page.rows[0].quote?.symbol).toBe(codes[0])
    expect(restored.refresh?.rows[0].availability).toBe('onlyNewer')
    expect(restored.refresh?.rows[0].shared).toEqual([])
    const fourth = approve(codes, many(moment + 212), restored)
    expect(fourth.refresh?.rows[0].shared).toHaveLength(1)
    expect(fourth.refresh?.older.receivedAt).toBe(restored.page.receivedAt)
    expect(JSON.stringify(fourth.refresh)).not.toContain(String(first.page.receivedAt))
  })
  it('checks single quote recency and will not borrow the group identity', () => {
    const s = [codes[0]]
    const first = approve(s, one())
    for (const item of [one(moment + 52), one(moment + 53, '2026-12-30'), one(moment + 53, day, true)])
      expect(acceptPage(s, item, first).accepted).toBe(false)
    const reply = one(moment + 53)
    reply.quote.evidence.groupSize = 2
    expect(acceptPage(s, reply, first).accepted).toBe(false)
    expect(approve(s, one(moment + 53), first).history.size).toBe(1)
  })
  it.each([
    (g: QuoteGroup) => {
      g.rows[0].symbol = codes[1]
    },
    (g: QuoteGroup) => {
      g.rows[0].quote!.symbol = codes[1]
    },
    (g: QuoteGroup) => {
      g.rows[1].quote!.receivedAt++
    },
    (g: QuoteGroup) => {
      g.rows[1].quote!.evidence.checkedAt++
    },
    (g: QuoteGroup) => {
      g.rows[0].quote!.evidence.requestedAt--
    },
    (g: QuoteGroup) => {
      g.rows[0].quote!.evidence.identity = 'request-only'
    },
    (g: QuoteGroup) => {
      g.rows[0].quote!.evidence.groupSize = 1
    },
    (g: QuoteGroup) => {
      g.rows[0].quote!.bars = []
    },
    (g: QuoteGroup) => {
      g.checkedAt = NaN
    },
    (g: QuoteGroup) => {
      g.checkedAt = Number.MAX_SAFE_INTEGER
      g.rows.forEach(r => {
        r.quote!.evidence.checkedAt = g.checkedAt
      })
    },
    (g: QuoteGroup) => {
      g.requestedAt = Infinity
    },
    (g: QuoteGroup) => {
      g.requestedAt = g.receivedAt + 1
    },
    (g: QuoteGroup) => {
      g.receivedAt = g.checkedAt + 1
    },
    (g: QuoteGroup) => {
      g.rows.reverse()
    },
    (g: QuoteGroup) => {
      g.rows.pop()
    },
    (g: QuoteGroup) => {
      for (const r of g.rows) r.quote = null
    },
  ])('rejects detached response %s', mutate => {
    const result = many()
    mutate(result.group)
    expect(acceptPage(codes, result).accepted).toBe(false)
  })
  it.each([
    'limit',
    'empty',
    'symbol',
    'clock',
    'busy',
    'network',
    'timeout',
    'format',
    'upstream',
    'unavailable',
    'cancelled',
  ] as const)('keeps %s failures visible without a replacement', issue => {
    const failure = acceptPage(codes, { ok: false, issue }, approve(codes, many()))
    expect(failure).toEqual({ accepted: false, reason: expect.any(String) })
  })
})
