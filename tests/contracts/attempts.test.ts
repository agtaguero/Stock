import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { type ResearchStatus } from '@stock/contracts'
import {
  type Charge,
  type Claim,
  type TaskSnapshot,
  localStatement,
  statement,
  wholeYuan,
} from '../../apps/desktop/renderer/research/attempts'
import {
  InputIssue,
  byteLimit,
  header,
  parseAttempts,
  readAttempts,
} from '../../apps/desktop/renderer/pilot/attemptInput'

const read = (name: string) => readFileSync('docs/evidence/p2/attempts' + name, 'utf8')
type Proof = {
  plan: number
  archived: boolean
  jobs: TaskSnapshot[]
  charges: Charge[]
  expected: object
}
const refs = JSON.parse(read('.json')) as { local: Record<string, Proof>; cloud: Record<string, object> }
const bytes = (s: string) => new TextEncoder().encode(s)
const before = read('-before.csv')
const after = read('-after.csv')
const parse = (s: string) => parseAttempts(bytes(s))
const local = (sample: Proof) =>
  localStatement(
    {
      plan: { id: sample.plan, jobs: sample.jobs.map(t => ({ ...t, report: t.sealed ? {} : null })) },
      charges: sample.charges,
    } as unknown as ResearchStatus,
    sample.archived,
  )

describe('研究后台逐笔对照', () => {
  it.each(Object.entries(refs.local))('%s', (_, example) => {
    expect(local(example).report).toEqual(example.expected)
    const revised = local({
      ...example,
      charges: [...example.charges].reverse().concat(example.charges),
    })
    expect(revised.report).toEqual(example.expected)
    expect(revised.charges).toHaveLength(example.charges.length)
  })
  it('只接受更早计划的待核回执，未采用的结算仍归原计划', () => {
    const two = refs.local['two-plans']
    expect(() => local({ ...two, archived: true })).toThrow()
    expect(() =>
      local({ ...two, charges: two.charges.map(c => (c.stage === 'unknown' ? { ...c, plan: 3 } : c)) }),
    ).toThrow()
    expect(() =>
      local({
        ...two,
        charges: two.charges.map(c => (c.stage === 'unknown' ? { ...c, stage: 'sent' } : c)),
      }),
    ).toThrow()
    const late = refs.local['after-late']
    expect(() => local({ ...late, jobs: late.jobs.map(j => ({ ...j, sealed: true })) })).toThrow()
    expect(local(late).report).toMatchObject({ finalFen: 120, jobs: [{ stage: 'cancelled' }] })
  })
  it('旧快照、孤立账单、缺失报告及假重试均不合计', () => {
    const s = refs.local.limited
    const row = s.charges[0]
    for (const update of [
      { updated: 'x' },
      { actualFen: 1 },
      { job: 'b' },
      { request: 'b' },
      { month: '2027-02' },
      { stage: 'reserved' as const, actualFen: null },
      { plan: 2 },
    ])
      expect(() => local({ ...s, charges: [...s.charges, { ...row, ...update }] })).toThrow()
    expect(() => local({ ...s, charges: s.charges.slice(1) })).toThrow()
    expect(() => local({ ...s, jobs: [...s.jobs, ...s.jobs] })).toThrow()
    expect(() => local({ ...s, jobs: [] })).toThrow()
    expect(() => local({ ...s, jobs: s.jobs.map(j => ({ ...j, request: 'missing' })) })).toThrow()
    expect(() =>
      local({
        ...s,
        charges: s.charges.map(c =>
          c.stage === 'released' ? { ...c, stage: 'settled', actualFen: 0 } : c,
        ),
      }),
    ).toThrow()
  })
  it('一笔超额与另一笔低于上界不抵消，安全整数范围内精确到分', () => {
    const ref = refs.local.limited
    const charges = ref.charges.map((c, i) => (i === 0 ? { ...c, actualFen: 225 } : c))
    expect(local({ ...ref, charges }).report.excessFen).toBe(25)
    for (const actualFen of [-1, 1.01, NaN, Infinity, Number.MAX_SAFE_INTEGER, 2 ** 53])
      expect(() =>
        local({ ...ref, charges: charges.map((c, i) => (i ? c : { ...c, actualFen })) }),
      ).toThrow()
    expect(wholeYuan(Number.MAX_SAFE_INTEGER)).toBe('¥90071992547409.91')
    expect(wholeYuan(0)).toBe('¥0.00')
  })
  it('套餐和按量由声明决定', () => {
    const route = 'deepseek-metered',
      stage = 'done'
    const job: Claim = {
      route,
      stage,
      id: 'T001',
      attempts: 1,
      order: ['R001'],
      request: 'R001',
      sealed: true,
    }
    const receipt: Charge = {
      job: job.id,
      plan: 1,
      month: '2027-01',
      reservedFen: 100,
      actualFen: 0,
      stage: 'settled',
      request: 'R001',
      updated: '',
    }
    expect(statement(1, [job], [receipt]).report.jobs[0].route).toBe(route)
    for (const bad of [undefined, [], ['R2'], ['R001', 'R001']])
      expect(() => statement(1, [{ ...job, order: bad }], [receipt])).toThrow()
  })
})

describe('只读去标识费用表', () => {
  it.each(['before', 'after'])('Python 对照和重复行 %s', phase => {
    const input = phase === 'before' ? before : after
    const rows = input.trimEnd().split('\n').slice(1)
    expect(parse(input)).toEqual({ report: refs.cloud[phase], repeated: 0 })
    expect(parse(['\uFEFF' + header, ...rows.reverse(), ...rows].join('\r\n'))).toEqual({
      report: refs.cloud[phase],
      repeated: rows.length,
    })
  })
  it('未决的套餐计量即使占用为零也要等待', () => {
    const one = parse(header + '\n' + before.split('\n').find(s => s.startsWith('T006')))
    expect(one.report).toMatchObject({ heldFen: 0, finalFen: null, pending: 1 })
    expect(one.report.jobs[0].stage).toBe('cancelled')
  })
  it.each([
    ['task,', 'x,'],
    ['T001', 'my-private-code'],
    ['T001', '=1+1'],
    ['T001', ' T001'],
    ['R001', 'R0001'],
    ['R007', 'R006'],
    ['R007', 'R008'],
    ['R008', 'R007'],
    ['3,2,R002', '3,3,R002'],
    ['3,1,R001', '3,0,R001'],
    ['3,1,R001', '3,4,R001'],
    ['3,1,R001', '4,1,R001'],
    ['3,1,R001', '03,1,R001'],
    [',done,', ',missing,'],
    ['R002,2026-12', 'R002,2027-02'],
    ['2026-12', '2026-13'],
    ['2026-12', '2026-1'],
    ['2026-12', '2026-00'],
    ['2026-12', '２０２６-１２'],
    ['settled,120,75', 'settled,120,'],
    ['settled,120,75', 'settled,0,75'],
    ['settled,120,75', 'unknown,120,'],
    ['settled,120,75', 'reserved,120,'],
    ['settled,120,75', 'sent,120,'],
    ['settled,120,75', 'settled,120,75.0'],
    ['settled,120,75', 'settled,120,-75'],
    ['settled,120,75', 'settled,120,1e3'],
    ['settled,120,75', 'settled,120,1000000000000'],
    ['settled,0,0', 'settled,0,9'],
    ['released,0,', 'released,0,0'],
    ['unknown,100,', 'unknown,100,0'],
    ['qwen-metered', 'openai-subscription'],
    ['openai-subscription', 'local'],
    ['openai-subscription', '__proto__'],
    ['waiting,0,0,,,,,', 'waiting,0,0,R100,,,,'],
    ['waiting,0,0,,,,,', 'done,0,0,,,,,'],
    ['waiting,0,0,,,,,', 'waiting,0,0,,,,'],
  ])('拒绝 %s → %s', (s, bad) => {
    const changed = before.replace(s, bad)
    expect(changed).not.toBe(before)
    expect(() => parse(changed)).toThrow(InputIssue)
  })
  it('截断、空行、明细缺失、重复冲突、超限和非法编码', () => {
    const sample = before.split('\n')[1]
    for (const src of [
      '',
      header,
      header + '\n',
      before + '\n',
      before.replace(sample + '\n', ''),
      before + sample.replace('released', 'sent'),
      header + ('\n' + sample).repeat(513),
    ])
      expect(() => parse(src)).toThrow(InputIssue)
    for (const data of [new Uint8Array([255]), new Uint8Array(byteLimit + 1)])
      expect(() => parseAttempts(data)).toThrow(InputIssue)
    expect(
      parse(header + '\nT004,qwen-metered,cancelled,1,1,R001,2026-12,settled,100,75'.repeat(512))
        .repeated,
    ).toBe(511)
  })
  it('本机读取先核对扩展名和大小，无效时不打开文件', async () => {
    for (const name of ['private.txt', 'private.csv']) {
      let read = false
      const file = {
        name,
        size: name.endsWith('csv') ? byteLimit + 1 : 120,
        slice() {
          read = true
        },
      } as unknown as File
      await expect(readAttempts(file)).rejects.toThrow(InputIssue)
      expect(read).toBe(false)
    }
    expect((await readAttempts(new File([before], 'PRIVATE.CSV'))).report).toEqual(refs.cloud.before)
  })
})
