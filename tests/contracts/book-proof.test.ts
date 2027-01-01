import { execFileSync } from 'node:child_process'
import { expect, it } from 'vitest'
import { bookHeader, parseBook, bookTime } from '../../apps/desktop/renderer/quotes/bookInput'
import {
  lateProof,
  proofLabel,
  replayBook,
  samplePlan,
  type ReceiptChoice,
  type ProofText,
} from '../../apps/desktop/renderer/quotes/bookDelay'
import demo from '../../apps/desktop/renderer/quotes/book-template.csv?raw'

const stamp = Date.parse('2026-03-28T00:00:00+08:00')
const read = async (csv = demo) => (await parseBook(new TextEncoder().encode(csv), stamp))!
it('同一单先由邮件满足 1 分钟，手机满足 5 分钟，迟到证明不会复用以前的盘口', async () => {
  const book = await read()
  const run = (proof: ProofText) => replayBook(book, { ...samplePlan, proof }, 'first')
  const result = run(lateProof)
  expect(result.rows.map(row => [row.via, row.from, row.price])).toEqual([
    [undefined, bookTime('09:30:00'), 2040],
    ['邮件', bookTime('09:31:40'), 2036],
    ['手机', bookTime('09:35:10'), 2036],
    ['手机', bookTime('09:45:10'), 2048],
    ['手机', bookTime('10:00:10'), null],
  ])
  const edge = (phone: string) => run({ phone, email: '', asOf: '' })
  expect(edge('09:31:14').rows[1].price).toBe(2045)
  expect(edge('09:31:15').rows[1].price).toBe(2036)
  expect(edge('09:54:59').rows[1].state).toBe('无合格报价')
  expect(edge('09:55:00').rows[1].state).toBe('送达未证实')
  expect(proofLabel(edge('09:55:00').plan.proof!.phone)).toContain('已失效')
  expect(run({ ...lateProof, phone: '09:31:40' }).rows[1].via).toBe('双路同刻')
  expect(
    run({ phone: '', email: '', asOf: '' })
      .rows.slice(1)
      .every(x => x.from === null && x.price === null),
  ).toBe(true)
  expect(replayBook(book, samplePlan, 'first').rows[1].price).toBe(2045)
})
it('截点只取已可见的事件，隐藏未来获证、本人查看、价格和剔除原因', async () => {
  const book = await read()
  const proof = { ...lateProof, asOf: '09:31:30' }
  const result = replayBook(book, { ...samplePlan, seen: '09:31:31', proof }, 'first')
  const truncated = { ...book, items: book.items.filter(row => row.visible <= bookTime(proof.asOf)!) }
  expect(result).toEqual(
    replayBook(truncated, { ...samplePlan, phone: '', proof: { ...proof, phone: '' } }, 'first'),
  )
  expect(proofLabel(result.plan.proof!.phone)).toBe('未获证')
  expect(proofLabel(result.plan.proof!.email)).toBe('09:30:40 送达 · 09:30:41 获证')
  expect(result.rows[1]).toMatchObject({ via: '邮件', state: '等待中', price: null })
  expect(result.rows[4].state).toBe('等完将失效')
  const fractional = (ready: string) =>
    [
      bookHeader,
      'DEMO,TEST19,2026-03-27,09:31:29.000000,09:31:29.000000,' +
        ready +
        ',' +
        ready +
        ',2044,2045,trading,raw',
    ].join('\n')
  const input = { ...samplePlan, proof: { ...proof, phone: '09:30:15' } }
  expect(replayBook(await read(fractional('09:31:30.000000')), input, 'phone').rows[1].price).toBe(2045)
  expect(replayBook(await read(fractional('09:31:30.000001')), input, 'phone').rows[1]).toMatchObject({
    state: '尚无合格报价',
    price: null,
    excluded: {},
  })
})
it('拒绝获证无送达、逆序、时分秒错误、错误对象和位于生效前的观察时点', async () => {
  const book = await read()
  for (const proof of [
    false,
    null,
    [],
    {},
    lateProof.phone,
    { ...lateProof, phone: '09:30:09' },
    { ...lateProof, email: '09:30:41.000' },
    { ...lateProof, asOf: '09:29:59' },
  ]) {
    expect(() => replayBook(book, { ...samplePlan, proof: proof as ProofText }, 'first')).toThrow()
  }
  for (const key of ['phone', 'email']) {
    expect(() => replayBook(book, { ...samplePlan, [key]: '', proof: lateProof }, 'first')).toThrow(
      '送达时刻',
    )
  }
})

type Suite = {
  seed: number
  side: 'buy' | 'sell'
  csv: string
  phone: string
  email: string
  views: { asOf: string; outcomes: Record<ReceiptChoice, unknown[]> }[]
}
it('独立按秒扫描检验 480 组送达与获证观察，乱序和逆序都不提前取价格', async () => {
  const suites: Suite[] = JSON.parse(
    execFileSync('python3', ['-I', 'tests/performance/p2_book_oracle.py', '--proof'], {
      encoding: 'utf8',
      timeout: 15000,
      maxBuffer: 4 * 1024 * 1024,
    }),
  )
  expect(suites.length).toBe(48)
  let checked = 0
  const states = new Set<string>()
  for (const { csv, seed, side, phone, email, views } of suites) {
    expect(views.length).toBe(10)
    const [header, ...rest] = csv.trimEnd().split('\n')
    for (const tape of [csv, [header, ...rest.reverse()].join('\n')]) {
      const book = await read(tape)
      for (const { asOf, outcomes } of views) {
        for (const path of ['first', 'phone', 'email', 'none'] as const) {
          const { rows } = replayBook(
            book,
            { ...samplePlan, side, limit: '20.40', seen: '09:31:10', proof: { phone, email, asOf } },
            path,
          )
          const got = rows.map(r => [
            r.state,
            r.from,
            r.price,
            r.item?.event ?? null,
            r.item?.visible ?? null,
            r.via ?? null,
          ])
          expect(got, [seed, path, asOf].join(' / ')).toEqual(outcomes[path])
          rows.forEach(r => states.add(r.state))
          checked += rows.length
        }
      }
    }
  }
  expect(checked).toBe(21888)
  expect(states).toEqual(
    new Set([
      '送达未证实',
      '计划已失效',
      '等待中',
      '尚无合格报价',
      '无合格报价',
      '候选报价',
      '等完将失效',
    ]),
  )
}, 30000)
