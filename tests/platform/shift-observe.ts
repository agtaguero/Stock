import type { Locator } from '@playwright/test'

// Only return bounded counts from the installed UI. The identity, prices and
// actual reference values of a stock must stay on the desktop.
export async function inspectShift(panel: Locator, before: string, after: string) {
  const origin = await panel.evaluate(
    (el, { before, after }) => {
      const text = (selector: string) => el.querySelector(selector)?.textContent ?? ''
      if (
        text('.table-stamp strong') !== after + ' · 历史收盘' ||
        text('.shift-stamp strong') !== before + ' → ' + after
      )
        return null
      const current = /^已读 (\d+) 行 · 范围外 (\d+) · 价格异常 (\d+) · 量额异常 (\d+)$/
        .exec(text('.table-stamp span'))
        ?.slice(1)
        .map(Number)
      const old = /^已读 (\d+) 行 · 范围外 (\d+) · 价格异常 (\d+) · 量额异常 (\d+) · 表内 (\d+) 条$/
        .exec(text('.shift-origin'))
        ?.slice(1)
        .map(Number)
      const rows = Number(/^匹配 (\d+) \/ \1 条$/.exec(text('.table-tally strong'))?.[1])
      if (!current || !old || !rows || !old[4]) return null
      current.push(rows)
      if (
        ![current, old].every(
          a =>
            a.every(n => Number.isSafeInteger(n) && n >= 0 && n <= 20000) &&
            a[0] === a[1] + a[2] + a[3] + a[4],
        )
      )
        return null
      return [old, current]
    },
    { before, after },
  )
  if (!origin) throw Error('Invalid paired source counts')
  async function totals() {
    const stats = await panel.evaluate(el => {
      const count = (s: string) => Number(/^(\d+)$/.exec(s)?.[1])
      const read = (key: string) =>
        count(el.querySelector('.shift-grid [data-group="' + key + '"] b')?.textContent ?? '')
      const table = (s: string) =>
        Array.from(el.querySelectorAll(s + ' tbody tr'), r =>
          Array.from(r.querySelectorAll('td'), v => count(v.textContent ?? '')),
        )
      const matrix = table('.shift-panes table'),
        days = table('.shift-days')
      const shared = read('shared'),
        onlyAfter = read('onlyAfter'),
        onlyBefore = Number(
          /^仅前日 (\d+) 只/.exec(el.querySelector('.shift-absent')?.textContent ?? '')?.[1],
        )
      const same = read('same'),
        changed = read('changed'),
        missing = read('missing'),
        redirected = read('redirected')
      const sum = (a: number[]) => a.reduce((s, v) => s + v, 0)
      if (![matrix, days].every(a => a.length === 4 && a.every(r => r.length === 4))) return null
      if (
        ![
          shared,
          onlyBefore,
          onlyAfter,
          same,
          changed,
          missing,
          redirected,
          ...matrix.flat(),
          ...days.flat(),
        ].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 20000)
      )
        return null
      if (
        same + changed + missing !== shared ||
        redirected > changed ||
        sum(matrix.flat()) !== shared ||
        sum(days[2]) !== onlyBefore ||
        sum(days[3]) !== onlyAfter ||
        !matrix.every(
          (row, i) =>
            sum(row) + days[2][i] === days[0][i] &&
            sum(matrix.map(r => r[i])) + days[3][i] === days[1][i],
        )
      )
        return null
      const tally = ['up', 'flat', 'down', 'unknown'].map(key =>
        Number(
          / (\d+)$/.exec(
            el.querySelector('.table-tally [data-move=' + key + ']')?.textContent ?? '',
          )?.[1],
        ),
      )
      if (!tally.every((n, i) => days[1][i] === n)) return null
      return { shared, onlyBefore, onlyAfter, same, changed, missing, redirected, matrix, days }
    })
    if (!stats) throw Error('Unbalanced daily rows')
    return stats
  }
  const all = await totals()
  if (all.shared + all.onlyBefore !== origin[0][4] || all.shared + all.onlyAfter !== origin[1][4])
    throw Error('Day counts do not match files')
  const market = panel.getByLabel('查看范围')
  await market.selectOption('SH')
  const sh = await totals()
  await market.selectOption('SZ')
  const sz = await totals()
  await market.selectOption('all')
  const flatten = (r: typeof all) => [
    r.shared,
    r.onlyBefore,
    r.onlyAfter,
    r.same,
    r.changed,
    r.missing,
    r.redirected,
    ...r.matrix.flat(),
    ...r.days.flat(),
  ]
  const one = flatten(sh),
    two = flatten(sz)
  if (!flatten(all).every((n, i) => n === one[i] + two[i])) throw Error('Missing market coverage')
  const n = Math.max(...all.matrix.flat())
  if (n) {
    const cell = panel.locator('.shift-panes td button').nth(all.matrix.flat().indexOf(n))
    await cell.press('Enter')
    const visible = await panel.evaluate((el, n) => {
      const selected = el.querySelector('.shift-panes [aria-pressed="true"] b')
      return (
        selected?.textContent === String(n) &&
        el.querySelector('.table-tally strong')?.textContent?.startsWith('匹配 ' + n + ' / ') &&
        el.querySelectorAll('button.table-row').length === Math.min(n, 8) &&
        !!el.querySelector('.shift-compare')
      )
    }, n)
    if (!visible) throw Error('Unverified group')
    await cell.press('Enter')
    if (JSON.stringify(await totals()) !== JSON.stringify(all)) throw Error('Grouping changed scope')
  }
  return { origin, all, sh, sz, largest: n }
}
