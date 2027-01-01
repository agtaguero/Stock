import { execFileSync } from 'node:child_process'
import { expect, it } from 'vitest'
import { parseBook, bookTime, second, type BookDay } from '../../apps/desktop/renderer/quotes/bookInput'
import {
  lateProof,
  receiptClocks,
  replayBook,
  samplePlan,
  type ReceiptChoice,
  type PlanText,
  type ClockLimits,
} from '../../apps/desktop/renderer/quotes/bookDelay'
import demo from '../../apps/desktop/renderer/quotes/book-template.csv?raw'

const stamp = Date.parse('2026-03-28T00:00:00+08:00')
const read = async (csv = demo) => (await parseBook(new TextEncoder().encode(csv), stamp))!
const input = { ...samplePlan, proof: lateProof }
const both = { phone: 1, email: 1 }
const fixed = { phone: 0, email: 0 }
const t = (time: string) => bookTime(time)!

it('送达前后各一秒会改变两个等待档，报价同秒不采用', async () => {
  const book = await read()
  const { rows } = receiptClocks(book, input, 'first', both)
  expect(rows.map(r => r.gate?.routes)).toEqual([['邮件'], ['手机'], ['手机'], ['手机']])
  expect(rows.map(r => r.segments.map(s => [s.price, s.state]))).toEqual([
    [[2036, '候选报价']],
    [
      [2036, '候选报价'],
      [2048, '候选报价'],
    ],
    [
      [2048, '候选报价'],
      [null, '无合格报价'],
    ],
    [[null, '计划已失效']],
  ])
  expect(rows[1].segments.map(s => [s.first, s.last])).toEqual([
    [t('09:35:09'), t('09:35:10')],
    [t('09:35:11'), t('09:35:11')],
  ])
  const clip = receiptClocks(book, input, 'first', { phone: 60, email: 60 })
  expect(clip.phone).toMatchObject({ first: t('09:30:00'), last: t('09:31:10') })
  expect(clip.email).toMatchObject({ first: t('09:30:00'), last: t('09:30:41') })
  expect(clip.rows[1].gate?.routes).toEqual(['手机', '邮件', '双路同刻'])
  expect(clip.rows[0].gate?.routes).toEqual(['邮件'])
})

it('未知或迟到不补证明，观察时点之后的材料不会进入敏感性检查', async () => {
  const book = await read()
  const proof = { ...lateProof, asOf: '09:31:39' }
  expect(receiptClocks(book, { ...input, proof }, 'first', both)).toEqual(
    receiptClocks(
      { ...book, items: book.items.filter(i => i.visible <= t(proof.asOf)) },
      { ...input, phone: '', proof: { ...proof, phone: '' } },
      'email',
      both,
    ),
  )
  const { rows } = receiptClocks(book, { ...input, proof }, 'first', both)
  expect(rows[0].segments.map(s => s.state)).toEqual(['尚无合格报价', '等待中'])
  const late = receiptClocks(
    book,
    { ...input, proof: { ...lateProof, phone: input.stop } },
    'phone',
    both,
  )
  expect(late.phone).toBeNull()
  expect(late.rows.every(r => r.gate === null && !r.segments.length)).toBe(true)
  expect(() => receiptClocks(book, samplePlan, 'phone', both)).toThrow(/获证/)
  expect(() => receiptClocks(book, { ...input, phone: '09:32:01' }, 'phone', both)).toThrow(/早于/)
  for (const key of ['phone', 'email'])
    for (const v of [-1, 61, 0.5, '1', null, NaN, Infinity])
      expect(() => receiptClocks(book, input, 'first', { ...both, [key]: v })).toThrow(/整数秒/)
})

it('2 万行也只单向遍历，等价不同笔和其间变化按行保留', async () => {
  const first = t('09:30:00')
  const edge = t('09:31:10')
  // Price is the same on the first and last record, with a different quote in between.
  const ticks = Array.from({ length: 20000 }, (_, i) => {
    const us = i < 19997 ? first + i : edge + (i - 19997) * second
    return {
      line: i + 2,
      event: us,
      visible: us,
      received: us,
      published: us,
      bid: 2039,
      ask: i === 19998 ? 2041 : 2040,
      status: 'trading' as const,
    }
  })
  const book: BookDay = { date: '2026-03-27', symbol: 'TEST19', precision: 6, items: ticks }
  const proposal = { ...input, proof: { ...lateProof, phone: '09:30:20' } }
  const result = receiptClocks(book, proposal, 'phone', both)
  expect(result.rows[0].segments.map(s => [s.item?.line, s.price])).toEqual([
    [19999, 2040],
    [20000, 2041],
    [20001, 2040],
  ])
  ticks[19998].ask = 2040
  expect(receiptClocks(book, proposal, 'phone', both).rows[0].segments).toHaveLength(3)
})

type Case = {
  seed: number
  csv: string
  plan: PlanText
  limits: ClockLimits
  outcomes: Record<ReceiptChoice, unknown[]>
}
it('独立穷举送达配对，逐段复验买卖、三种精度、时段、获证和双路先后', async () => {
  const cases: Case[] = JSON.parse(
    execFileSync('python3', ['-I', 'tests/performance/p2_book_oracle.py', '--clock'], {
      encoding: 'utf8',
      maxBuffer: 4 * 1024 * 1024,
      timeout: 20000,
    }),
  )
  expect(cases.length).toBe(288)
  let checked = 0
  for (const { csv, seed, plan, limits, outcomes } of cases) {
    const [header, ...records] = csv.trimEnd().split('\n')
    for (const tape of [csv, [header, ...records.reverse()].join('\n')]) {
      const book = await read(tape)
      for (const path of ['first', 'phone', 'email', 'none'] as const) {
        const { rows } = receiptClocks(book, plan, path, limits)
        const got = rows.map(r => [
          r.gate?.routes.slice().sort() ?? [],
          r.segments.map(s => [
            s.first,
            s.last,
            s.state,
            s.price,
            s.item?.event ?? null,
            s.item?.visible ?? null,
          ]),
        ])
        expect(got, [seed, path].join('/')).toEqual(outcomes[path])
        const exact = receiptClocks(book, plan, path, fixed)
        const original = replayBook(book, plan, path)
        for (const [i, r] of exact.rows.entries()) {
          const row = original.rows[i + 1]
          expect(r.gate?.first ?? null).toBe(row.from)
          if (row.from === null) expect(r.segments).toHaveLength(0)
          else
            expect(r.segments).toEqual([
              { first: row.from, last: row.from, state: row.state, price: row.price, item: row.item },
            ])
          checked++
        }
      }
    }
  }
  expect(checked).toBe(9216)
}, 30000)
