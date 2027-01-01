import { describe, expect, it } from 'vitest'
import { yearExample } from '../../apps/desktop/renderer/pilot/yearExample'
import { inspectYear, type YearRow } from '../../apps/desktop/renderer/pilot/yearReview'
import { fees, stressYear, stress } from '../../apps/desktop/renderer/pilot/yearGaps'
import proof from '../../docs/evidence/p2/year-gaps.json'
import original from '../../docs/evidence/p2/year-review.json'

const fresh = () => inspectYear(yearExample()).report.stages[2]
function values(gains: (bigint | null)[]) {
  return fresh().rows.map((row, i): YearRow => {
    const value = gains[i]
    return value == null
      ? { ...row, issue: 'signal-missing', gross: null }
      : { ...row, issue: '', gross: [String(value), '0', '0', '0'] }
  })
}
function runAll(rows: YearRow[]) {
  return ([0, 1] as const).flatMap(pick =>
    ([3, 2] as const).flatMap(ref => fees.map(fee => stressYear(rows, pick, ref, fee))),
  )
}

describe('B 队跨年四表的缺口与成本试算', () => {
  it('从四份日线独立复现 Python 的 28 组及 308 项，不改变首次报告', () => {
    const stage = fresh()
    expect(proof.source).toBe(original.result)
    expect(proof.snapshot).toBe(original.snapshot)
    expect([fees, stress]).toEqual([proof.fees, proof.stress])
    const cases = runAll(stage.rows)
    expect(cases).toHaveLength(28)
    expect(cases.flatMap(s => s.scenarios)).toHaveLength(308)
    expect(cases).toEqual(proof.results)
    expect(stage).toEqual(original.report.stages[2])
    expect(cases[14].removal).toEqual({
      state: 'reversed',
      first: 40,
      last: 68,
      taken: 3,
      before: '2820248',
      remaining: '-1755679',
    })
    expect([cases[14].cost, cases[14].minimum, cases[21].cost, cases[21].minimum]).toEqual([
      '19',
      '-222',
      '13',
      '-157',
    ])
  })
  it('颠倒行序和候选表序，逐格结果不变', () => {
    const files = yearExample()
      .reverse()
      .map(v => {
        const [head, ...lines] = new TextDecoder().decode(v).trim().split('\n')
        return new TextEncoder().encode([head, ...lines.reverse()].join('\r\n'))
      })
    const report = inspectYear([...files.slice(1), files[0]]).report
    expect(runAll(report.stages[2].rows)).toEqual(proof.results)
  })
  it('修改最后一组的入场行只增加这一个缺口，不对缺口换人或给胜负', () => {
    const rows = fresh().rows
    const files = yearExample()
    files[2] = new TextEncoder().encode(
      new TextDecoder()
        .decode(files[2])
        .split('\n')
        .filter(line => !line.startsWith(rows[79].days[1] + ','))
        .join('\n'),
    )
    const changed = inspectYear(files).report.stages[2].rows
    expect(changed.slice(0, -1)).toEqual(rows.slice(0, -1))
    expect(changed.at(-1)?.issue).toBe('open-missing')
    for (const item of runAll(changed)) {
      expect(item.wins + item.losses + item.ties).toBe(73)
      expect(item.missing).toBe(7)
      expect(item.omitted[3].count).toBe(55)
    }
  })
  it('无数据与全期打平分别处理，不将空值当零', () => {
    expect(stressYear(values([]), 0, 3, 0)).toMatchObject({
      total: null,
      cost: null,
      minimum: null,
      scenarios: [],
      removal: { state: 'empty' },
    })
    expect(stressYear(values(Array(80).fill(0n)), 0, 3, 0)).toMatchObject({
      total: '0',
      cost: '0',
      minimum: null,
      scenarios: [],
      ties: 80,
      removal: { state: 'behind' },
    })
    const single = stressYear(values([2n]), 0, 3, 0)
    expect(single.omitted[0]).toEqual({ count: 0, total: null })
    expect(single.omitted[1]).toEqual({ count: 1, total: '2' })
    expect(single.removal).toEqual({ state: 'all', first: 0 })
  })
  it('整基点取界严格区分同分与领先，保留大整数及最小微差', () => {
    const solo = values([0n])
    for (const basis of [-1n, 0n, 1n, 790000n, -790000n, 10n ** 25n, -(10n ** 25n)]) {
      for (const fee of fees) {
        solo[0].gross![0] = String(basis)
        const item = stressYear(solo, 0, 3, fee)
        const t = BigInt(item.minimum!)
        const s = basis - BigInt(fee) * 10000n
        const at = BigInt(item.cost!)
        expect(s + t * 790000n).toBeGreaterThan(0n)
        expect(s + (t - 1n) * 790000n).toBeLessThanOrEqual(0n)
        expect(basis - at * 10000n).toBeLessThanOrEqual(0n)
        if (at) expect(basis - (at - 1n) * 10000n).toBeGreaterThan(0n)
      }
    }
  })
  it('相同贡献先去较早的窗口，去掉所有窗口和仍有平局分开', () => {
    expect(stressYear(values([null, 9n, -9n, 9n, 0n]), 0, 2, 0).removal).toEqual({
      state: 'reversed',
      first: 1,
      last: 1,
      taken: 1,
      before: '9',
      remaining: '0',
    })
    expect(stressYear(values([33n, 22n, 33n]), 0, 3, 0).removal).toEqual({ state: 'all', first: 0 })
    expect(stressYear(values([3n, 1n, 3n, -2n, 3n]), 0, 3, 0).removal).toEqual({
      state: 'reversed',
      first: 0,
      last: 4,
      taken: 3,
      before: '2',
      remaining: '-1',
    })
  })
  it('缺行、错期、跳过成本档、混用缺口与有效值一律阻止试算', () => {
    const real = fresh().rows
    expect(() => stressYear(real.slice(1), 0, 3, 0)).toThrow()
    expect(() => stressYear([...real].reverse(), 0, 3, 0)).toThrow()
    expect(() => stressYear(real, 0, 3, 19)).toThrow()
    const rows = values([0n])
    for (const gross of [null, ['1'], ['+2', '0', '0', '0'], ['1e5', '0', '0', '0']]) {
      rows[0].gross = gross
      expect(() => stressYear(rows, 0, 3, 0)).toThrow()
    }
    rows[0].issue = 'close-fixed'
    rows[0].gross = ['0', '0', '0', '0']
    expect(() => stressYear(rows, 0, 3, 0)).toThrow()
  })
})
