import { describe, it, expect } from 'vitest'
import oracle from './benchmark-result.json'
import csv from '../../docs/evidence/p2/benchmark.csv?raw'
import {
  reconstruct,
  summarize,
  included,
  category,
  portion,
  options,
  stops,
  pairs,
} from '../../apps/desktop/renderer/pilot/benchmark'
import { TableIssue, readNumeric, sizeLimit } from '../../apps/desktop/renderer/pilot/benchmarkInput'

const bytes = (s: string) => new TextEncoder().encode(s)
const read = (s: string) => readNumeric(bytes(s))
function alter(n: number, column: number, value: string) {
  const rows = csv.split('\n')
  const a = rows[n].split(',')
  a[column] = value
  rows[n] = a.join(',')
  return rows.join('\n')
}

describe('D 队 · 在到期题范围内独立复算', () => {
  for (const scenario of options)
    for (const stop of stops)
      for (const [index, pair] of pairs.entries()) {
        if (index > 0 && scenario === 'disjoint') continue
        const key = [scenario, stop, ...pair].join('/')
        it(key, () => {
          const rows = reconstruct(index, scenario, stop)
          expect(rows).toHaveLength(stop)
          const data = summarize(rows)
          expect(data).toEqual(oracle[key as keyof typeof oracle])
          for (const side of [data.left, data.right]) {
            expect(side.absent + side.invalid + side.late + side.timely).toBe(stop)
          }
          expect(rows.filter(included)).toHaveLength(data.common)
        })
      }
  it('核对旧题与错题', () => {
    const rows = reconstruct(0, 'baseline', 20)
    const summary = summarize(rows)
    expect(portion(summary.left.correct, summary.common)).toBe('94.12%')
    expect(portion(summary.right.correct, summary.common)).toBe('88.24%')
    expect(portion(1, 32)).toBe('3.13%')
    expect(portion(0, 0)).toBe('—')
    expect(category(rows[1])).toBe('right')
    expect(category(rows[6])).toBe('left')
    expect(category(rows[13])).toBe('left')
    expect(category(rows[17])).toBe('unavailable')
    expect(rows[18].sides[0]).toMatchObject({ state: 'late', seconds: 61, tokens: 270 })
    const changed = reconstruct(0, 'exposed', 20)
    expect(changed.filter(r => category(r) === 'excluded').map(r => r.number)).toEqual([2, 7, 14])
    expect(changed[1].sides[0]).toMatchObject({ cause: 'summary', answer: 165 })
    expect(changed[6].sides[1]).toMatchObject({ cause: 'budget', answer: 110 })
    expect(changed[13].sides[1]).toMatchObject({ cause: 'material', answer: 390 })
    const again = reconstruct(0, 'second', 20)
    expect(again[1].reviewer?.answer).toBe(156)
    expect(again[1].sides).toEqual(rows[1].sides)
    expect(reconstruct(0, 'baseline', 0)).toEqual([])
  })
  it('每份只按当时可见的最后证据，冲突撤分，原样重送不加费', () => {
    const view = (stop: 10 | 15 | 20) => reconstruct(1, 'baseline', stop).map(r => r.sides[1])
    const past = view(10)
    expect(past[9]).toMatchObject({ answer: 105, state: 'timely', seconds: 45, fee: 4, last: 45 })
    const later = view(15)
    expect(later[9]).toMatchObject({
      state: 'conflict',
      fee: null,
      tokens: null,
      answer: null,
      observed: [270, 270],
      last: 65,
    })
    expect(past).toEqual(view(10))
    expect(later[11]).toMatchObject({ copies: 1, fee: 4, last: 75, seconds: 45 })
    expect(later[3]).toMatchObject({ state: 'identity', answer: null, tokens: 270, fee: 4 })
    expect(later[2].state).toBe('cut')
    expect(later[5].state).toBe('envelope')
    expect(later[7].state).toBe('usage')
    expect(later[14].state).toBe('absent')
    expect(view(20)[15].state).toBe('late')
    expect(() => reconstruct(1, 'disjoint', 20)).toThrow()
  })
  it('枚举全部不一致方向和极端值', () => {
    const rows = read(csv)
    for (let n = 0; n <= 20; n++) {
      const count = Array(n + 1).fill(0)
      // Explicitly count bit patterns, independent of the page's recurrence.
      for (let bits = 0; bits < 2 ** n; bits++) {
        let ones = 0
        for (let b = bits; b; b &= b - 1) ones++
        count[ones]++
      }
      for (let a = 0; a <= n; a++) {
        for (const [i, r] of rows.entries()) {
          for (const [j, c] of r.sides.entries()) {
            c.state = 'timely'
            c.answer = r.expected + Number(i < n && i < a === (j === 1))
          }
        }
        const edge = Math.min(a, n - a)
        const expected = count.reduce((z, v, k) => z + (k <= edge || k >= n - edge ? v : 0), 0)
        const report = summarize(rows)
        expect(report.tail).toEqual(n === 0 ? null : [expected, 2 ** n])
        expect(report.review).toBe(n >= 8)
        expect(summarize(rows.slice(0, 16)).review).toBe(false)
      }
    }
  })
})
describe('本人无文字数字表', () => {
  it('只按表中数值，接受换行和负数，保留已知零与未核', () => {
    const parsed = read('\uFEFF' + csv.replaceAll('\n', '\r\n'))
    expect(parsed).toEqual(read(csv.trimEnd()))
    expect(summarize(parsed)).toEqual(summarize(reconstruct(0, 'baseline', 20)))
    expect(parsed[19].sides[0].fee).toBeNull()
    expect(parsed[3].expected).toBe(-70)
    expect(parsed[4].sides[0].answer).toBe(0)
    expect(read(alter(1, 2, '0'))[0].sides[0].state).toBe('timely')
    expect(read(alter(1, 2, '60'))[0].sides[0].state).toBe('late')
    expect(read(alter(1, 6, '0'))[0].sides[0].fee).toBe(0)
    expect(read(alter(1, 5, ''))[0].sides[0].tokens).toBeNull()
    expect(summarize(read(alter(1, 4, '2'))).excluded).toBe(1)
    expect(summarize(read(alter(2, 4, '1'))).left.wrong).toBe(1)
  })
  for (const [i, v] of [
    [0, '2'],
    [0, '01'],
    [1, '-0'],
    [1, '-1000000001'],
    [1, '1.1'],
    [1, '=10+20'],
    [1, '\t5'],
    [1, '3\r'],
    [1, '3%'],
    [2, ''],
    [2, '3601'],
    [3, ''],
    [3, '0.0'],
    [3, '1e3'],
    [3, ' 0'],
    [4, '4'],
    [5, 'NaN'],
    [5, '10000001'],
    [6, '-1'],
    [7, '+1'],
    [8, '１２３'],
    [9, '-1'],
    [10, 'x'],
    [11, '1000000001'],
  ] as const) {
    it('严格列 ' + i + ' ' + JSON.stringify(v), () =>
      expect(() => read(alter(1, i, v))).toThrow(TableIssue),
    )
  }
  it('拒绝打乱题号、替换表头、夹带空行、空表、二进制与超大文件，错误不回显', () => {
    for (const raw of [
      csv.replace('id', 'my_data'),
      csv + '\n',
      csv.split('\n').slice(0, 20).join('\n'),
      csv.replace('1,100', '2,100'),
      alter(1, 1, 'private,extra'),
      alter(1, 2, 'private'),
    ]) {
      let message = ''
      try {
        read(raw)
      } catch (e) {
        if (e instanceof TableIssue) message = e.message
      }
      expect(message.length).toBeGreaterThan(1)
      expect(message).not.toMatch(/private|my_data/)
    }
    for (const b of [new Uint8Array(), new Uint8Array([255]), new Uint8Array(sizeLimit + 1)])
      expect(() => readNumeric(b)).toThrow(TableIssue)
  })
})
