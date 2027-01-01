import type { Locator } from '@playwright/test'

// Preregistered in tests/performance/ratio-breaks.md. Only public event
// labels and categories leave this check. Never print recovered prices.
const cases = {
  SH: [
    ['2024-06-27', '2024-06-28', '0.105', false],
    ['2025-06-19', '2025-06-20', '0.095', true],
    ['2026-06-29', '2026-06-30', '0.065', true],
    ['2026-10-16', '2026-10-19', '0.015', true],
  ],
  SZ: [
    ['2023-06-13', '2023-06-14', '0.285', true],
    ['2024-06-13', '2024-06-14', '0.719', true],
    ['2024-10-09', '2024-10-10', '0.246', true],
    ['2025-06-11', '2025-06-12', '0.362', true],
    ['2025-10-14', '2025-10-15', '0.236', true],
    ['2026-06-11', '2026-06-12', '0.360', true],
    ['2026-09-23', '2026-09-24', '0.249', true],
  ],
} as const
const types = ['rise', 'fall', 'near', 'mixed', 'gap'] as const
const matches = ['both', 'amount', 'rounded', 'different'] as const
function category<const T extends readonly string[]>(allow: T, value: string | null): T[number] {
  const found = allow.find(v => v === value)
  if (!found) throw Error('unexpected comparison category')
  return found
}

export async function inspectLongRatios(modal: Locator, venue: keyof typeof cases, pairs: number) {
  await modal.getByRole('radio', { name: '复权比例', exact: true }).click()
  const panel = modal.getByRole('region', { name: '相邻日比例核对' })
  await panel.waitFor()
  const expected = venue === 'SH' ? '600667.SH' : '000001.SZ'
  if (!(await panel.locator('header p').textContent())?.startsWith(expected + ' ·'))
    throw Error('displayed code mismatch')
  const qualityWarning = !!(await modal.locator('.daily-alert').count())
  const read = (s: string) => panel.locator(s)
  const summary = await read('[data-count]').evaluateAll(nodes =>
    nodes.map(n => Number(/^(\d+) 对$/.exec(n.textContent ?? '')?.[1])),
  )
  if (
    summary.length !== 6 ||
    summary[0] !== pairs ||
    summary.slice(1).reduce((s, n) => s + n, 0) !== pairs
  )
    throw Error('ratio summary mismatch')
  await panel.getByRole('combobox', { name: '日期范围' }).selectOption('all')
  const date = panel.getByRole('combobox', { name: '后一开市日' })
  if ((await date.locator('option').count()) !== pairs) throw Error('incomplete list')
  const scores = []
  for (const [record, ex, amount, primary] of cases[venue]) {
    const key = venue + ex
    const exists = await date.locator('option[value="' + ex + '"]').count()
    if (!exists) {
      scores.push({ key, primary, state: 'outside' })
      continue
    }
    await date.selectOption(ex)
    const days = read('.ratio-day > b')
    if ((await days.first().textContent()) !== record || (await days.last().textContent()) !== ex)
      throw Error('non-adjacent days')
    const state = category(types, await read('.ratio-values').getAttribute('data-result'))
    const field = panel.getByLabel('含税现金（元）')
    if (state === 'gap' || state === 'mixed') {
      if (await field.count()) throw Error('invalid comparison enabled')
      scores.push({ key, primary, state })
      continue
    }
    if (
      (await field.inputValue()) !== '' ||
      (await panel.getByRole('combobox', { name: '公告单位' }).inputValue()) !== 'share'
    )
      throw Error('stale amount')
    await field.fill(amount)
    const match = category(matches, await read('[data-match]').getAttribute('data-match'))
    scores.push({ key, primary, state, match })
  }
  return { summary, scores, qualityWarning }
}
