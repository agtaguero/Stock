import { describe, it, expect } from 'vitest'
import data from '../../docs/evidence/p2/cloud-trial.json'
import expected from './cloud-trial-result.json'
import {
  readTrial,
  reviewTrial,
  TrialProblem,
  trialFields,
  trialLimit,
} from '../../apps/desktop/renderer/pilot/cloudTrial'

const parse = (value: string) => readTrial(new TextEncoder().encode(value))
const totals = (value: string) => reviewTrial(parse(value)).totals
const src = data.closed.trim().split('\n')
const edit = (name: string, value: unknown, i = 7, rows = src) => {
  const k = trialFields.split(',').indexOf(name)
  if (k < 0) throw Error(name)
  const copy = [...rows],
    fields = copy[i].split(',')
  fields[k] = String(value)
  copy[i] = fields.join(',')
  return copy
}
const change = (name: string, value: unknown, i = 7) => edit(name, value, i).join('\n')

describe('首批云端试运行记录', () => {
  it('与独立复算逐日对照，9 个情景共 125 段', () => {
    let prefixes = 0
    for (const key of Object.keys(data) as (keyof typeof data)[]) {
      const file = parse(data[key])
      for (let n = 1; n <= file.rows.length; n++) {
        const actual = reviewTrial(file, n)
        expect(actual.totals).toEqual(expected[key][n - 1])
        expect(
          totals(
            data[key]
              .trim()
              .split('\n')
              .slice(0, n + 1)
              .join('\n'),
          ),
        ).toEqual(actual.totals)
        prefixes++
      }
    }
    expect(prefixes).toBe(125)
  })
  it('第九天只短一格，日后恢复也保留，工具轮次不计作新交付', () => {
    const trial = parse(data.desk)
    const early = reviewTrial(trial, 6),
      ok = reviewTrial(trial, 8),
      late = reviewTrial(trial)
    expect(early.totals.resets).toBe(0)
    expect(early.missing).toContain('未满 7 天')
    expect(ok.totals.result).toBe('review')
    expect(late.days.filter(r => r.stop.length > 0).map(r => [r.day.day, r.short])).toEqual([
      ['2027-01-12', -1],
    ])
    expect(late.totals).toMatchObject({
      logged: 14,
      requests: 35,
      tools: 5,
      bDone: 18,
      dirDone: 12,
      stopDays: 1,
      result: 'stop',
    })
    expect(late.stop).toEqual(['短期不足'])
    expect(() => reviewTrial(trial, 0)).toThrow(TrialProblem)
    expect(() => reviewTrial(trial, 1.01)).toThrow(TrialProblem)
    expect(() => reviewTrial(trial, 15)).toThrow(TrialProblem)
  })
  it('两个窗口各自检查，零余量不等于未知，256 个界限组合', () => {
    const values = ['?', 0, 1, 2]
    let checked = 0
    for (const s of values)
      for (const k of values)
        for (const w of values)
          for (const l of values) {
            let copy = src
            for (const [name, x] of [
              ['shortLeft', s],
              ['shortKeep', k],
              ['weekLeft', w],
              ['weekKeep', l],
            ] as const)
              copy = edit(name, x, 4, copy)
            const violation =
              (typeof s === 'number' && typeof k === 'number' && s < k) ||
              (typeof w === 'number' && typeof l === 'number' && w < l)
            const state = violation ? 'stop' : [s, k, w, l].includes('?') ? 'incomplete' : 'review'
            expect(totals(copy.join('\n')).result).toBe(state)
            checked++
          }
    expect(checked).toBe(256)
  })
  it('缺日、未证实、跨错窗口都不能当成观察到的周变化', () => {
    for (const item of [
      data.gap,
      data.unverified,
      change('reset', '?'),
      change('week', 1),
      change('week', '?'),
      change('week', 3),
      change('week', 2, 6),
    ]) {
      expect(totals(item)).toMatchObject({ resets: 0, result: 'incomplete' })
    }
    expect(totals(change('reset', 1, 9))).toMatchObject({ resets: 1, result: 'incomplete' })
    expect(totals(data.gap)).toMatchObject({ span: 14, gaps: 1, logged: 13 })
  })
  it('桌面、关窗和独立服务器分别核验，任一资格失效均停，有费用和缺项都保留', () => {
    expect(reviewTrial(parse(data.server)).stop).toContain('后台许可未通过')
    for (const field of ['licensed', 'listed', 'fields', 'background']) {
      expect(totals(change(field, 0)).result).toBe('stop')
      expect(totals(change(field, '?')).result).toBe('incomplete')
    }
    expect(totals(change('personal', 1)).result).toBe('stop')
    expect(totals(change('personal', '?')).result).toBe('incomplete')
    expect(totals(change('extraFen', 1)).result).toBe('stop')
    expect(totals(change('extraFen', '?'))).toMatchObject({
      unknownFees: 1,
      knownFen: 0,
      result: 'incomplete',
    })
    expect(totals(data.pending)).toMatchObject({
      unknownFees: 1,
      knownFen: 2,
      pending: 1,
      failed: 1,
      timeouts: 1,
      result: 'stop',
    })
    for (const key of ['openai', 'qwen', 'deepseek']) {
      const item = data.closed.replaceAll(',plan,', ',' + key + ',')
      expect(reviewTrial(parse(item)).stop).toEqual(['按量通道未开放'])
    }
  })
  it('同一行重送忽略，冲突和跨批一律拒绝', () => {
    const shuffled = [trialFields, ...src.slice(1).reverse(), src[1], src[3]].join('\r\n')
    expect(parse('\ufeff' + shuffled).duplicates).toBe(2)
    expect(totals(shuffled)).toEqual(totals(data.closed))
    expect(() => parse(data.closed + edit('peakSec', 12)[7])).toThrow(TrialProblem)
    for (const [field, val] of [
      ['route', 'openai'],
      ['mode', 'open'],
      ['grant', 'G990'],
      ['tier', 'T02'],
      ['model', 'V012'],
      ['host', 'linux'],
    ])
      expect(() => parse(change(field, val))).toThrow(TrialProblem)
  })
  it('拒绝任意文本、超界、小数、公式、不平的分母和不实日期，不回显原值', () => {
    const bad = [
      ['day', '2027-02-29'],
      ['day', '2026-12-02'],
      ['day', '2027-1-08'],
      ['grant', 'G0123'],
      ['grant', 'secret-1'],
      ['background', 2],
      ['licensed', -1],
      ['week', 0],
      ['tools', 100],
      ['bDone', 4],
      ['dirJobs', 5],
      ['peakSec', '1.2'],
      ['shortKeep', '01'],
      ['weekKeep', '1e2'],
      ['requests', '?'],
      ['requests', 1],
      ['pending', 1],
      ['personal', 3],
      ['extraFen', ''],
      ['extraFen', '999999999'],
    ]
    for (const [key, v] of bad) expect(() => parse(change(String(key), v))).toThrow(TrialProblem)
    for (const record of [
      '',
      data.desk + '\n',
      data.closed + '\rdemo',
      data.desk.replace('plan', '=secret'),
      data.closed.replace('plan', 'https://not-valid.invalid'),
      data.desk.replace('G001', 'secret@example.invalid'),
      data.desk.replace('plan', 'plan,unrelated'),
      data.desk.repeat(7),
    ]) {
      expect(() => parse(record)).toThrow(TrialProblem)
      expect(() => parse(record)).not.toThrow(/secret|invalid|unrelated/)
    }
    for (const bytes of [new Uint8Array(trialLimit + 1), new Uint8Array([0xff])])
      expect(() => readTrial(bytes)).toThrow(TrialProblem)
  })
})
