import { describe, expect, it } from 'vitest'
import archive from '../../docs/evidence/p2/tied-sample.json'
import example from '../../docs/evidence/p2/tied-sample.csv?raw'
import {
  at,
  clock,
  compareOrder,
  demo,
  fixture,
  items,
  providers,
  times,
  trials,
  TableIssue,
} from '../../apps/desktop/renderer/pilot/tiedSample'
import { bytesLimit, header, parseTable, seconds } from '../../apps/desktop/renderer/pilot/tiedInput'

const bytes = (s: string) => new TextEncoder().encode(s)
const parse = (s: string) => parseTable(bytes(s))
const one = '1,2,1,5,09:00:00,09:00:09,15:20:00'

describe('B 队 · 先按当时身份处理同分，再换号', () => {
  for (const [stop, time] of times.entries()) {
    it(clock(time) + ' · 与 Python D 队逐版、逐次、逐路复算', () => {
      const known = archive[stop]
      const base = at(fixture(), time)
      expect(base.ranking.length).toBe(known.pool)
      expect(base.benchmark).toEqual(items.filter(k => stop !== 1 || k !== 1))
      expect(base.boundary).toBe(known.cut)
      expect(base.tied).toBe(known.tied)
      expect(base.slots).toBe(known.slots)
      expect(base.sum).toBe(known.sum)
      expect(base.above).toBe(known.above)
      expect(base.selected[39].id).toBe(Number(known.last.slice(-3)))
      expect(base.ranking[40].id).toBe(Number(known.next.slice(-3)))
      expect(at(parse(example), time)).toEqual(demo(stop, 0, 0).local)
      for (const trial of trials) {
        const names = base.ranking.map(x => x.id)
        const labels = new Set<string>()
        for (const c of providers.keys()) {
          const { local, byAlias, question } = demo(stop, trial, c)
          expect(local.ranking.map(x => x.id)).toEqual(names)
          expect(local.benchmark).toEqual(base.benchmark)
          expect(JSON.stringify(question)).not.toMatch(
            /TEST|id|revision|line|published|received|available/,
          )
          expect(question.map(x => x.label)).toEqual(question.map(x => x.label).sort())
          expect(question.map(x => x.score).sort()).toEqual(base.selected.map(x => x.score).sort())
          for (const row of question) labels.add(row.label)
          for (const [alt, col] of [
            [local.byFile, 0],
            [byAlias, c + 1],
          ] as const) {
            const diff = compareOrder(local, alt)
            expect(diff.replaced.length).toBe(known.differences[trial][col])
            expect(diff.added.length).toBe(diff.replaced.length)
            expect([...diff.added, ...diff.replaced].every(r => r.score === base.boundary)).toBe(true)
          }
        }
        expect(labels.size).toBe(120)
      }
    })
  }
  it('不从未来取回撤出的记录，最高版本只看可用时刻', () => {
    const rows = fixture().reverse()
    expect(at(rows, 54004).ranking).toEqual([])
    expect(at(rows, 54005).selected[0].id).toBe(1)
    expect(at(rows, 55200).removed).toBe(1)
    expect(at(rows, 55200).ranking[248].id).toBe(7)
    expect(
      at(rows, 55201)
        .selected.slice(0, 2)
        .map(x => x.id),
    ).toEqual([1, 250])
    const conflict = { ...rows[0], score: 0 }
    expect(at([conflict, ...rows], 55200).selected.length).toBe(40)
    expect(() => at([conflict, ...rows], 55201)).toThrow('冲突')
  })
  it('本机表按原始整数排序，重送同版本不用新行号，基准包含未选者', () => {
    const txt = [
      header,
      one.replace('1,2,', '7,2,'),
      one,
      one,
      one.replace('1,2,', '8,1,').replace(',5,', ',-1,'),
    ].join('\r\n')
    const s = at(parse('\ufeff' + txt), 55200, 1)
    expect(s.selected[0]).toMatchObject({ id: 1, line: 3 })
    expect(s.benchmark).toEqual([1, 7, 8])
    expect(s.tied).toBe(2)
    expect(s.slots).toBe(1)
    expect(compareOrder(s, s.byFile).replaced[0].id).toBe(1)
    expect(at(parse(header + '\n' + one.replace('1,5,', '0,,')), 55200).removed).toBe(1)
  })
  for (const text of ['', '0:00:00', '24:00:00', '09:60:00', '03:59:60', '00:00:01.0', '09:30:00 '])
    it('时间格式不符 ' + text, () => expect(() => seconds(text)).toThrow(TableIssue))
  for (const value of [0, 1, 59, 60, 3600, 55199, 55200, 86399])
    it('按秒往返 ' + value, () => expect(seconds(clock(value))).toBe(value))
  it('表头与总量', () => {
    for (const data of [
      bytes(''),
      bytes('item\n' + one),
      bytes(header),
      bytes(header + '\n' + (one + '\n').repeat(2049)),
      new Uint8Array([255]),
      new Uint8Array(bytesLimit + 1),
    ])
      expect(() => parseTable(data)).toThrow(TableIssue)
    expect(parse(header + '\n' + (one + '\n').repeat(2048))).toHaveLength(2048)
  })
  for (const part of [
    '0,2,1,5',
    '251,2,1,5',
    '01,2,1,5',
    '1,0,1,5',
    '1,10000,1,5',
    '1,2,0,5',
    '1,2,1,',
    '1,2,2,5',
    '1,2,1,05',
    '1,2,1,1.5',
    '1,2,1,2e3',
    '1,2,1,1000001',
    '1,2,1,-0',
    '1,2,1,-1000001',
    '1,2,1,=5',
    '1,2,1,5,9',
  ])
    it('不接受 ' + part, () =>
      expect(() => parse(header + '\n' + one.replace('1,2,1,5', part))).toThrow(TableIssue),
    )
  it('非法时序、借用时点和名额', () => {
    for (const t of ['16:10:00', '08:59:59', '15:20'])
      expect(() => parse(header + '\n' + one.replace('09:00:09', t))).toThrow(TableIssue)
    for (const bad of [0, -1, 251, 1.1, NaN]) expect(() => at(fixture(), 55199, bad)).toThrow(TableIssue)
    expect(() => demo(0, 32, 0)).toThrow(TableIssue)
    expect(() => demo(0, 0, 3)).toThrow(TableIssue)
    expect(() => demo(3, 0, 0)).toThrow(TableIssue)
  })
})
