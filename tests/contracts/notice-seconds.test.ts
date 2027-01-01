import { describe, expect, it } from 'vitest'
import { channels } from '../../apps/desktop/renderer/pilot/backgroundLedger'
import { compareSeconds, maxExtra, scope } from '../../apps/desktop/renderer/pilot/backgroundSeconds'

describe('同样的秒数分别增加到送达和获证', () => {
  it('第 5 秒和第 65 秒分别错过同一候选，不把另一渠道当成必然的补偿', () => {
    const times = (n: number) => compareSeconds('phone', 'single', n).rows[0]!.cells.map(c => c.at)
    expect(times(4)).toEqual([75, 75, 75])
    expect(times(5)).toEqual([75, 311, 75])
    expect(times(6)).toEqual([75, 311, 75])
    expect(times(64)).toEqual([75, 311, 75])
    expect(times(65)).toEqual([75, 311, 311])
    expect(times(66)).toEqual([75, 311, 311])
    expect(compareSeconds('phone', 'single', 0).rows.map(r => r.changes)).toEqual([
      { arrival: 5, proof: 65 },
      { arrival: 1, proof: 301 },
      { arrival: 1, proof: 901 },
      null,
    ])
    expect(compareSeconds('email', 'single', 0).rows.map(r => r.changes)).toEqual([
      { arrival: 211, proof: 271 },
      { arrival: 571, proof: 871 },
      { arrival: 560, proof: 1460 },
      null,
    ])
    expect(compareSeconds('email', 'both', 1460).rows.map(r => r.changes)).toEqual([
      null,
      null,
      null,
      null,
    ])
    const tie = compareSeconds('phone', 'both', 30).rows[0]!.cells[1]!
    expect(tie.via).toEqual(['phone', 'email'])
    expect(tie.price).toBe(2036)
  })
  it('穷举到撤销时刻，独立找首个结果不同的整秒，保留合看下不变的格子', () => {
    let cases = 0
    let different = 0
    const counts: Record<string, number> = {}
    for (const route of channels)
      for (const how of scope) {
        const own = route === 'phone' ? 10 : 40
        const max = 1500 - own
        expect(maxExtra(route)).toBe(max)
        const zero = compareSeconds(route, how, 0).rows
        const seen = zero.map(
          () => ({ arrival: null, proof: null }) as { arrival: number | null; proof: number | null },
        )
        for (let s = 0; s <= max; s++) {
          const { rows } = compareSeconds(route, how, s)
          if (rows.map(r => r.wait).join() !== '1,5,15,30') throw Error('等待档不一致')
          rows.forEach(({ wait, cells }, r) => {
            if (cells.map(c => c.shift).join() !== 'usual,arrival,proof') throw Error('对照列不一致')
            const passive = (route === 'phone' ? 40 : 10) + wait * 60
            const [arrive, prove] = [cells[1]!, cells[2]!]
            if (arrive.at !== prove.at || arrive.label !== prove.label) different++
            cells.forEach(({ shift, start, label, at, price, via, known, delivered }, c) => {
              const original = own + wait * 60
              const active = c === 0 ? original : c === 1 ? original + s : Math.max(original, own + s)
              const gate = how === 'both' ? Math.min(active, passive) : active
              const first =
                gate < 75
                  ? [75, 2045]
                  : gate < 311
                    ? [311, 2036]
                    : gate < 911
                      ? [911, 2048]
                      : [null, null]
              const result = gate >= 1500 ? '计划已失效' : first[0] === null ? '无合格报价' : '候选报价'
              const eligible = ['phone', 'email'].filter(k =>
                k === route ? gate === active : how === 'both' && gate === passive,
              )
              if (
                start !== gate ||
                at !== first[0] ||
                price !== first[1] ||
                label !== result ||
                via.join() !== eligible.join() ||
                delivered !== own + (c === 1 ? s : 0) ||
                known !== own + (c ? s : 0)
              )
                throw Error([route, s, how, wait, shift, '与独立算例不符'].join(' '))
              const base = zero[r]!.cells[0]!
              if (shift !== 'usual' && (first[0] !== base.at || result !== base.label))
                seen[r]![shift] ??= s
              const key = price === null ? label : String(price)
              counts[key] = (counts[key] ?? 0) + 1
              cases++
            })
          })
        }
        expect(seen).toEqual(zero.map(r => r.changes ?? { arrival: null, proof: null }))
      }
    expect(cases).toBe(70848)
    expect(different).toBe(5569)
    expect(counts).toEqual({
      2045: 7505,
      2036: 13296,
      2048: 18352,
      无合格报价: 11451,
      计划已失效: 20244,
    })
  })
  it('拒绝小数、负数、非法渠道和越过撤销时刻', () => {
    for (const n of [-1, NaN, Infinity, 1.2, 1491])
      expect(() => compareSeconds('phone', 'single', n)).toThrow()
    expect(() => compareSeconds('email', 'both', 1461)).toThrow()
    expect(() => compareSeconds('sms' as 'phone', 'single', 0)).toThrow()
    expect(() => compareSeconds('phone', 'bad' as 'single', 0)).toThrow()
  })
})
