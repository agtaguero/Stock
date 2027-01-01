import { expect, it } from 'vitest'
import type { SessionTable } from '@stock/contracts'
import { selectRows, type Row } from '../../apps/desktop/renderer/quotes/sessionRows'
import {
  previousSession,
  follows,
  verified,
  groupName,
  moves,
  reference,
  directions,
} from '../../apps/desktop/renderer/quotes/sessionShift'

function make(id: number, price: number, prior: number | null): Row {
  const symbol = id % 2 ? String(600000 + id) + '.SH' : String(id).padStart(6, '0') + '.SZ'
  return {
    pinned: id % 5 === 0,
    name: '',
    key: id % 7 === 0 ? '青山' : '白水',
    entry: {
      symbol,
      openFen: price,
      highFen: price,
      lowFen: price,
      closeFen: price,
      priorFen: prior,
      shares: null,
      amountFen: null,
    },
  }
}
const now = Date.parse('2027-01-05T00:00:00+08:00')
function data(date: string, t: number): SessionTable {
  return {
    source: 'moneytree',
    date,
    requestedAt: t,
    receivedAt: t + 1,
    checkedAt: t + 2,
    total: 6,
    outside: 1,
    badPrice: 1,
    badActivity: 2,
    entries: [make(1, 99, 101).entry, make(2, 101, 99).entry],
  }
}
const first = data('2027-01-04', now)
const second = data('2026-12-31', now + 2)
it('只找相邻的已知开市日，周末、假日和日历边界不推算', () => {
  expect(previousSession(first.date)).toBe(second.date)
  expect(previousSession('2026-02-24')).toBe('2026-02-13')
  expect(previousSession('2025-10-09')).toBe('2025-09-30')
  for (const day of ['2025-01-02', '2027-01-01', '2026-12-26', '2026-02-29', '2028-03-06', '', '03-26'])
    expect(previousSession(day)).toBeNull()
  expect(follows(second, first)).toBe(true)
  expect(follows(first, second)).toBe(false)
  expect(follows({ ...second, date: '2026-12-30' }, first)).toBe(false)
  expect(follows({ ...second, requestedAt: now + 1 }, first)).toBe(false)
})
it('两次分别核验来源、数量、回显日期和时间顺序', () => {
  for (const change of [
    { outside: -1, badPrice: 3 },
    { total: 7 },
    { badPrice: 0.5, badActivity: 2.5 },
    { entries: [second.entries[1], second.entries[1]] },
    { requestedAt: now + 4 },
    { checkedAt: now + 2 },
    { receivedAt: Infinity },
    { receivedAt: now + 3.2 },
    { checkedAt: NaN },
    { requestedAt: 0 },
    { date: '2027-01-01' },
    { source: 'other' },
    { total: 20001, outside: 19996 },
    { entries: [], total: 4 },
  ]) {
    const invalid = { ...second, ...change } as SessionTable
    expect(verified(invalid)).toBe(false)
    expect(follows(invalid, first)).toBe(false)
    expect(follows(second, invalid)).toBe(false)
  }
})
it('前收只作独立的反事实核对，逐一验证四种方向和可能的改变', () => {
  let n = 0
  for (let then = 97; then <= 103; then++)
    for (let last = 97; last <= 103; last++)
      for (const ref of [null, 97, 98, 99, 100, 101, 102, 103]) {
        const a = make(1, then, null),
          b = make(1, last, ref)
        const details = reference(a.entry, b.entry)
        const firstSign = ref === null ? null : Math.sign(last - ref)
        const otherSign = Math.sign(last - then)
        expect(details).toEqual({
          mark: ref === null ? 'missing' : ref === then ? 'same' : 'changed',
          alternative: otherSign > 0 ? 'up' : otherSign < 0 ? 'down' : 'flat',
          redirected: ref !== null && otherSign !== firstSign,
        })
        expect(b.entry.priorFen).toBe(ref)
        n++
      }
  expect(n).toBe(392)
})
it('当前没有行也保留前日独有，检查两边重复与无交集', () => {
  const a = make(3, 101, 100),
    b = make(4, 98, 100)
  for (const [l, r] of [
    [[a], [b]],
    [[a], []],
    [[], [b]],
    [[], []],
  ]) {
    const shift = directions(l, r)!
    expect(shift.onlyBefore).toEqual(l)
    expect(shift.select('onlyAfter')).toEqual(r)
    expect(shift.select('shared')).toEqual([])
    expect(shift.select(null)).toBe(r)
    expect(shift.select('up-down')).toEqual([])
  }
  expect(directions([a, a], [b])).toBeNull()
  expect(directions([a], [b, b])).toBeNull()
  expect(groupName('unknown-flat')).toBe('待核 → 平盘')
  expect(groupName('onlyAfter')).toBe('仅当日')
})
it('市场、简称和收藏对两表同样生效，筛选出的每一格都保留当日排序', () => {
  const prices = [99, 100, 101, null]
  const old = Array.from({ length: 567 }, (_, i) => make(i + 1, 100, prices[i % 4])).reverse()
  const current = Array.from({ length: 572 }, (_, i) => make(i + 4, 100, prices[Math.floor(i / 4) % 4]))
  const keys = (rows: Row[]) => rows.map(r => r.entry.symbol)
  let coverage = 0
  for (const market of ['all', 'SH', 'SZ', 'pinned'] as const)
    for (const needle of ['', '青山', '000', '６００', '无'])
      for (const order of ['gains', 'declines', 'amount', 'code'] as const) {
        const left = selectRows(old, market, needle, 'code')
        const right = selectRows(current, market, needle, order)
        const d = directions(left, right)!
        const pairs = right.map(r => ({ a: left.find(v => v.entry.symbol === r.entry.symbol), b: r }))
        const shared = pairs.filter(p => p.a)
        expect(d.select('shared')).toEqual(shared.map(p => p.b))
        expect(d.select('onlyAfter')).toEqual(pairs.filter(p => !p.a).map(p => p.b))
        const codes = new Set(keys(right))
        expect(d.onlyBefore).toEqual(left.filter(r => !codes.has(r.entry.symbol)))
        let count = 0
        for (const [i, from] of moves.entries())
          for (const [j, to] of moves.entries()) {
            const expected = shared.filter(
              p => p.a!.entry.priorFen === prices[i] && p.b.entry.priorFen === prices[j],
            )
            const got = d.select(`${from}-${to}`)
            expect(keys(got)).toEqual(keys(expected.map(p => p.b)))
            count += got.length
            coverage += 1
          }
        expect(count).toBe(shared.length)
        expect(count).toBe(
          d.select('same').length + d.select('changed').length + d.select('missing').length,
        )
        expect(d.select('redirected')).toEqual(d.select('changed'))
      }
  expect(coverage).toBe(1280)
})
it('可对照两张各两万行的表，前导零、两边不对称和末行都保留', () => {
  const a = Array.from({ length: 20000 }, (_, i) => make(i + 1, 500, 501))
  const b = Array.from({ length: 20000 }, (_, i) => make(i + 2, 501, 500))
  const report = directions(a, b)!
  expect(report.select('down-up')).toHaveLength(19999)
  expect(report.select('down-up')[0].entry.symbol).toBe('000002.SZ')
  expect(report.onlyBefore).toEqual([a[0]])
  expect(report.select('onlyAfter')).toEqual([b[19999]])
  expect(report.select('same')).toHaveLength(19999)
  expect(report.select('redirected')).toEqual([])
})
