// Independent review. The script emits only seeded synthetic history.
import { execFileSync } from 'node:child_process'
import { expect, it } from 'vitest'
import { parseBook } from '../../apps/desktop/renderer/quotes/bookInput'
import {
  replayBook,
  type PlanText,
  type ReceiptChoice,
} from '../../apps/desktop/renderer/quotes/bookDelay'

type Scenario = {
  seed: number
  csv: string
  plan: PlanText
  outcomes: Record<ReceiptChoice, unknown[]>
}

it('逐笔与独立 Python 复核比对 192 组，正反行序不改变四种回执口径的合格报价', async () => {
  const cases: Scenario[] = JSON.parse(
    execFileSync('python3', ['-I', 'tests/performance/p2_book_oracle.py'], {
      encoding: 'utf8',
      maxBuffer: 4 * 1024 * 1024,
      timeout: 15000,
    }),
  )
  expect(cases.length).toBe(192)
  const stamp = Date.parse('2026-03-28T00:00:00+08:00')
  let checked = 0
  const states = new Set<string>()
  for (const example of cases) {
    const [header, ...data] = example.csv.trimEnd().split('\n')
    for (const text of [example.csv, [header, ...data.reverse()].join('\n')]) {
      const book = (await parseBook(new TextEncoder().encode(text), stamp))!
      for (const path of ['first', 'phone', 'email', 'none'] as const) {
        const { rows } = replayBook(book, example.plan, path)
        const found = rows.map(row => [
          row.state,
          row.from,
          row.price,
          row.item?.event ?? null,
          row.item?.visible ?? null,
        ])
        expect(found, 'seed ' + example.seed + ' / ' + path).toEqual(example.outcomes[path])
        for (const row of rows) states.add(row.state)
        checked += rows.length
      }
    }
  }
  expect(checked).toBe(9216)
  expect(states).toEqual(new Set(['候选报价', '无合格报价', '计划已失效', '送达未证实']))
}, 30000)
