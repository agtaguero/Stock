import type { Locator } from '@playwright/test'
import type { inspectShift } from './shift-observe'

// Only return bounded aggregate counts. Never return a row, address, price or
// factor from an installed application, including on a failed assertion.
export async function inspectSessionFactors(
  panel: Locator,
  before: string,
  day: string,
  base: Awaited<ReturnType<typeof inspectShift>>,
) {
  const controls = panel.locator('.factor-grid')
  const files = await controls.evaluate(
    (el, pair) => {
      const counts = Array.from(el.querySelectorAll('.factor-stamp'), (v, i) => {
        const m = /^(\d{4}-\d\d-\d\d) · 已读 (\d+) 行 · 范围外 (\d+) · 因子异常 (\d+) · 可用 (\d+)/.exec(
          v.textContent ?? '',
        )
        if (!m || m[1] !== pair[i]) return []
        return m.slice(2).map(Number)
      })
      return counts.length === 2 &&
        counts.every(
          v =>
            v.length === 4 &&
            v[0] === v[1] + v[2] + v[3] &&
            v[3] > 0 &&
            v.every(n => n >= 0 && n <= 20000),
        )
        ? counts
        : null
    },
    [day, before],
  )
  if (!files) throw Error('Unexpected factor counts')
  const venue = panel.getByLabel('查看范围')
  async function check(key: 'all' | 'SH' | 'SZ') {
    if (key !== 'all') await venue.selectOption(key)
    const shift = base[key === 'all' ? 'all' : key === 'SH' ? 'sh' : 'sz']
    const info = await controls.evaluate(el => {
      const read = (id: string) =>
        Number(/^(\d+)$/.exec(el.querySelector('[data-bucket="' + id + '"] b')?.textContent ?? '')?.[1])
      const matrix = ['same', 'changed', 'missing'].map(origin =>
        ['same', 'rounds', 'apart', 'missing'].map(r => read(origin + '-' + r)),
      )
      const status = ['both', 'noBefore', 'noDay', 'neither'].map(read)
      const changed = read('changedFactor')
      const redirected = read('redirected')
      const all = [...matrix.flat(), ...status, changed, redirected]
      return all.every(n => Number.isSafeInteger(n) && n >= 0 && n <= 20000)
        ? { matrix, status, changed, redirected }
        : null
    })
    if (!info) throw Error('Invalid factor groups')
    const sum = (items: number[]) => items.reduce((a, b) => a + b, 0)
    if (
      sum(info.status) !== shift.shared ||
      info.changed > info.status[0] ||
      info.redirected !== shift.redirected ||
      info.matrix.some((row, i) => sum(row) !== [shift.same, shift.changed, shift.missing][i]) ||
      info.matrix[2][3] !== shift.missing ||
      sum(info.matrix.map(row => row[3])) < shift.shared - info.status[0]
    )
      throw Error('Factor and direction counts disagree')
    return info
  }
  const all = await check('all'),
    sh = await check('SH'),
    sz = await check('SZ')
  await venue.selectOption('all')
  const values = (v: typeof all) => [...v.matrix.flat(), ...v.status, v.changed, v.redirected]
  const a = values(sh),
    b = values(sz)
  if (!values(all).every((n, i) => a[i] + b[i] === n)) throw Error('Market totals do not match')
  let checked = 0
  for (const [i, n] of all.matrix.flat().entries()) {
    const button = controls.locator('td button').nth(i)
    if (!n) {
      if (await button.isEnabled()) throw Error('Empty group selectable')
      continue
    }
    await button.press('Enter')
    const selected = await panel.evaluate(
      (el, { n, i }) => {
        const label = ['精确相同', '取整后相同', '仍不同', '待核'][i % 4]
        return (
          el.querySelector('.factor-count[aria-pressed="true"] b')?.textContent === String(n) &&
          el.querySelector('.table-tally strong')?.textContent?.startsWith('匹配 ' + n + ' / ') &&
          el.querySelectorAll('button.table-row').length === Math.min(n, 8) &&
          el.querySelector('.factor-line strong')?.textContent === '换算核对 · ' + label
        )
      },
      { n, i },
    )
    if (!selected) throw Error('Factor group did not select the correct rows')
    checked++
    await button.press('Enter')
  }
  return {
    files,
    all,
    sh,
    sz,
    checked,
    prices: base.origin,
    shared: base.all.shared,
    onlyBefore: base.all.onlyBefore,
    onlyAfter: base.all.onlyAfter,
  }
}
