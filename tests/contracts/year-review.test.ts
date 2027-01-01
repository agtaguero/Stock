import { describe, it, expect } from 'vitest'
import { yearExample } from '../../apps/desktop/renderer/pilot/yearExample'
import { inspectYear, measure, nearest, signCheck } from '../../apps/desktop/renderer/pilot/yearReview'
import { dailyRows } from '../../apps/desktop/renderer/quotes/dailyRows'
import { BarFileError } from '../../apps/desktop/renderer/quotes/barFile'
import archive from '../../docs/evidence/p2/year-review.json'

const read = (data: Uint8Array) => new TextDecoder().decode(data)
const bytes = (data: string) => new TextEncoder().encode(data)
function change(index: number, f: (value: string) => string) {
  const values = yearExample()
  values[index] = bytes(f(read(values[index])))
  return values
}
function coded() {
  const names = ['sh.600667', 'sz.000001', 'sh.601001', 'sz.300001']
  return yearExample().map((d, i) => bytes(read(d).replace(/,(Q0[1-3]|REF),/g, ',' + names[i] + ',')))
}
describe('B-YEAR/1 原始四表复核', () => {
  it('each signal, issue, daily ratio, exact tail, costs, quarters and cumulative loss match the separate record', () => {
    const { report } = inspectYear(yearExample())
    expect(report).toEqual(archive.report)
    expect(report.stages[2].all.checks.map(r => r.status)).toEqual(['failed', 'weak'])
    expect(report.stages[2].all.checks[1].within).toBe(false)
  })
  it('commuting the first three files, lines, BOM and CRLF leaves all results intact', () => {
    const files = yearExample().map(raw => {
      const [head, ...lines] = read(raw).trimEnd().split('\n')
      return bytes('\uFEFF' + [head, ...lines.reverse()].join('\r\n') + '\r\n')
    })
    expect(inspectYear([files[2], files[0], files[1], files[3]]).report).toEqual(archive.report)
  })
  it('real identifier formats only affect identity and stable ties', () => {
    const rows = coded()
    const out = inspectYear(rows)
    expect(out.report.names).toEqual(['000001.SZ', '600667.SH', '601001.SH', '300001.SZ'])
    expect(inspectYear([rows[1], rows[2], rows[0], rows[3]]).report).toEqual(out.report)
    expect(out.report.stages[2].all.valid).toBe(74)
  })
  it('synthetic identities cannot be used as live comparison evidence', () => {
    expect(() =>
      dailyRows(yearExample()[0], { mode: 'stock', symbol: '600667.SH', before: '2027-01-01' }),
    ).toThrow('代码')
  })
  it('a final gap cannot change any earlier signal or shift observations across time', () => {
    const result = inspectYear(yearExample()).report
    const end = result.stages[2].rows.at(-1)!
    const data = change(0, s =>
      s
        .split('\n')
        .filter(l => !l.startsWith(end.days[2] + ','))
        .join('\n'),
    )
    const next = inspectYear(data).report
    expect(next.stages.slice(0, 2)).toEqual(result.stages.slice(0, 2))
    expect(next.stages[2].rows.slice(0, -1)).toEqual(result.stages[2].rows.slice(0, -1))
    expect(next.stages[2].rows.at(-1)).toEqual({ ...end, gross: null, issue: 'close-missing' })
    expect(next.stages[2].all.valid).toBe(73)
  })
  it('exact comparison catches two offsetting records even if sums match', () => {
    const s = inspectYear(yearExample()).report.stages[2]
    const prior = s.all.lines.map(i => i.net)
    const before = structuredClone(s.rows)
    const [one, , two] = before
    one.gross![0] = String(BigInt(one.gross![0]) + 10n)
    two.gross![0] = String(BigInt(two.gross![0]) - 10n)
    expect(measure(before).lines.map(i => i.net)).toEqual(prior)
    expect(before).not.toEqual(archive.report.stages[2].rows)
  })
  it('true ties choose the smallest identity, even on the low side', () => {
    const s = read(yearExample()[2])
    const data = ['Q03', 'Q02', 'Q01', 'REF'].map(code => bytes(s.replaceAll('Q03', code)))
    const group = inspectYear(data).report.stages[0].rows[0]
    expect(group.picks).toEqual(['Q01', 'Q01'])
    expect(new Set(group.gross).size).toBe(1)
  })
  it('zero available rows stays insufficient, not a zero performance claim', () => {
    const tiny = yearExample().map(r => bytes(read(r).split('\n').slice(0, 2).join('\n')))
    const { all, rows } = inspectYear(tiny).report.stages[2]
    expect(all.valid).toBe(0)
    expect(all.checks.every(v => v.status === 'short')).toBe(true)
    expect(rows.every(r => r.picks === null && !r.gross)).toBe(true)
  })
  it('accepts four-place prices and half away from zero, no binary float tie', () => {
    expect(nearest(-1n, 2n)).toBe(-1n)
    expect(nearest(1n, 2n)).toBe(1n)
    expect(nearest(4n, 3n)).toBe(1n)
    expect(() => nearest(1n, 0n)).toThrow()
    const rows = change(0, s => s.replace(/^(\d{4}-\d\d-\d\d,Q01,\d+\.\d\d)/m, '$100'))
    expect(inspectYear(rows).report).toEqual(archive.report)
  })
  it('a flat paired window is omitted from the one-sided sign tail', () => {
    expect(signCheck([1n, 1n, 1n, 1n, 1n, 0n], true)).toMatchObject({
      within: false,
      status: 'weak',
      space: '32',
    })
    expect(signCheck([1n, 1n, 1n, 1n, 1n, 1n, 0n], true)).toMatchObject({
      within: true,
      status: 'met',
      space: '64',
    })
    expect(signCheck([0n], true)).toMatchObject({ within: false, status: 'failed' })
    expect(signCheck([1n], false).status).toBe('short')
  })
  it('rejects absent, repeated, mislabeled and mixed identities', () => {
    const files = yearExample()
    expect(() => inspectYear(files.slice(1))).toThrow('三只候选')
    expect(() => inspectYear([files[0], files[1], files[0], files[3]])).toThrow('不同标的')
    expect(() => inspectYear(files.slice().reverse())).toThrow('指定对照 REF')
    expect(() => inspectYear([...files.slice(0, 3), coded()[3]])).toThrow('不能与股票代码混用')
  })
  it.each([
    ['extra column', (s: string) => s.replace('volume', 'private_notes')],
    ['uncovered', (s: string) => s.replace('2025', '2027')],
    ['invalid symbol', (s: string) => s.replace('Q01', 'sh.000001')],
    ['wrong stock', (s: string) => s.replace('Q01', 'Q02')],
    ['adjusted', (s: string) => s.replace(',3,1\n', ',1,1\n')],
    ['overlong', (s: string) => s.repeat(12)],
    ['duplicate', (s: string) => s + s.split('\n')[1]],
    ['markup', (s: string) => s.replace('Q01', '<script>')],
    ['formula', (s: string) => s.replace('Q01', '=1')],
    ['null', () => ''],
  ] as const)('rejects %s and does not repeat unknown text', (_id, mutate) => {
    const caller = () => inspectYear(change(0, mutate))
    expect(caller).toThrow(BarFileError)
    expect(caller).not.toThrow(/<script>|private_notes|=1/)
  })
})
