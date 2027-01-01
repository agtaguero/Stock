import type { Locator } from '@playwright/test'

// Inspect only fixed counts and predicates. No price, row, URL or company name
// leaves the page, even when the downloaded data does not match the sample.
export async function inspectTable(panel: Locator, symbol: string, day: string) {
  const stamp = await panel.evaluate((el, day) => {
    const root = el.querySelector('.table-stamp')
    const valid = root?.querySelector('strong')?.textContent === day + ' · 历史收盘'
    const text = root?.querySelector('span')?.textContent ?? ''
    const m = /^已读 (\d+) 行 · 范围外 (\d+) · 价格异常 (\d+) · 量额异常 (\d+)$/.exec(text)
    const note = el.querySelector('details')?.textContent ?? ''
    const scoped =
      note.includes('发财树 MoneyTree') &&
      note.includes('不含盘后交易') &&
      note.includes('未提供可核实的盘中时钟')
    if (!valid || !m || !scoped) return null
    const [total, outside, badPrice, badActivity] = m.slice(1).map(Number)
    return { total, outside, badPrice, badActivity }
  }, day)
  if (!stamp || stamp.total > 20000) throw Error('Unverified table')
  const count = () =>
    panel.evaluate(el => {
      const tally = el.querySelector('.table-tally')
      const numbers = /^匹配 (\d+) \/ (\d+) 条$/.exec(tally?.querySelector('strong')?.textContent ?? '')
      const read = (key: string) =>
        Number(
          (/ (\d+)$/.exec(tally?.querySelector('[data-move=' + key + ']')?.textContent ?? '') ?? [])[1],
        )
      if (!numbers) return null
      const match = Number(numbers[1]),
        rows = Number(numbers[2]),
        up = read('up'),
        down = read('down'),
        flat = read('flat'),
        unknown = read('unknown')
      if (
        match !== up + down + flat + unknown ||
        match > rows ||
        el.querySelectorAll('button.table-row').length !== Math.min(8, match)
      )
        return null
      return { match, rows, up, down, flat, unknown }
    })
  const all = await count()
  if (
    !all ||
    !all.rows ||
    all.match !== all.rows ||
    all.rows + stamp.outside + stamp.badPrice + stamp.badActivity !== stamp.total
  )
    throw Error('Missing rows')
  const menu = (name: string) => panel.getByRole('combobox', { name, exact: true })
  const scope = menu('查看范围')
  await scope.selectOption('SH')
  const sh = await count()
  await scope.selectOption('SZ')
  const sz = await count()
  if (
    !sh ||
    !sz ||
    !sh.match ||
    !sz.match ||
    sh.rows !== all.rows ||
    sz.rows !== all.rows ||
    (['up', 'down', 'flat', 'unknown', 'match'] as const).some(key => sh[key] + sz[key] !== all[key])
  )
    throw Error('Market totals')
  await scope.selectOption('all')
  await menu('排序').selectOption('gains')
  const first = await panel.locator('button.table-row').first().getAttribute('aria-pressed')
  if (first !== 'true') throw Error('First after sort')
  await scope.selectOption('pinned')
  const pinned = await count()
  if (!pinned || pinned.match !== 1) throw Error('Pinned record')
  await panel.getByLabel('表内查找').fill(symbol.slice(0, 6))
  const item = panel.locator('button.table-row')
  if ((await item.count()) !== 1) throw Error('Lookup')
  await item.press('Enter')
  const detail = await panel.evaluate((el, id) => {
    const box = el.querySelector('.table-selected')
    const selected = box?.querySelector('strong')?.textContent === id
    const states = ['相同', '不同', '精度不同', '缺项']
    const match = Array.from(box?.querySelectorAll('.table-mark') ?? [], node => {
      const v = node.getAttribute('data-state')
      return v && node.textContent === '日线' + v ? states.indexOf(v) : -1
    })
    const prices = Array.from(box?.querySelectorAll('.table-values dd:not(.table-mark)') ?? [], node =>
      Number(node.textContent?.replaceAll(',', '')),
    )
    const valid =
      prices.length === 6 &&
      prices.slice(0, 4).every(n => n > 0) &&
      prices[2] <= Math.min(prices[0], prices[3]) &&
      prices[1] >= Math.max(prices[0], prices[3])
    const activity = prices.slice(4).every(n => Number.isFinite(n) && n >= 0)
    const dated = box?.textContent?.includes('原价日线比较') ?? false
    return { selected, valid, activity, dated, match }
  }, symbol)
  if (
    !detail.selected ||
    !detail.valid ||
    !detail.dated ||
    detail.match.length !== 6 ||
    detail.match.includes(-1)
  )
    throw Error('Unverified comparison')
  return { ...stamp, sh, sz, pinned: pinned.match, ...detail }
}
