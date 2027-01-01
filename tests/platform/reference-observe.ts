import type { Locator } from '@playwright/test'

// Read only counts and the results of in-page comparisons. No quotes, DOM,
// links, provider messages or file rows leave the installed app in a live run.
export async function inspectReferences(section: Locator) {
  const summary = await section.evaluate(el => {
    const integers = (selector: string, n: number) => {
      const v = (el.querySelector(selector)?.textContent ?? '').match(/\d+/g)?.map(Number) ?? []
      if (v.length !== n || v.some(x => x > 20000)) throw Error('unexpected summary')
      return v
    }
    const [different] = integers('.reference-overview strong', 1)
    const [eligible, same, missing, absent] = integers('.reference-overview p:first-of-type', 4)
    const [exact, rounded, apart, unchecked] = integers('.reference-overview p:nth-of-type(2)', 4)
    const [aligned, mismatch, rawOnly, quoteOnly] = integers('.reference-context>p:first-of-type', 4)
    const [factorDates, factorOnly] = integers('.reference-context>p:nth-of-type(2)', 2)
    const context = el.querySelector('.reference-context details')
    const readings = context?.querySelectorAll('strong') ?? []
    return {
      eligible,
      same,
      different,
      missing,
      absent,
      exact,
      rounded,
      apart,
      unchecked,
      aligned,
      mismatch,
      rawOnly,
      quoteOnly,
      factorDates,
      factorOnly,
      receipts:
        readings.length === 2 &&
        Array.from(readings).every(label =>
          /接收于 \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(label.textContent ?? ''),
        ),
      separate:
        el.textContent?.includes('不更改上方报价') &&
        el.textContent.includes('尚未向交易所核实') &&
        el.textContent.includes('未给出盘中成交时刻'),
    }
  })
  const s = summary
  if (
    !s.receipts ||
    !s.separate ||
    !s.eligible ||
    s.absent > s.missing ||
    s.eligible !== s.same + s.different + s.missing ||
    s.exact + s.rounded + s.apart + s.unchecked !== s.eligible ||
    s.aligned + s.mismatch + s.rawOnly !== s.eligible ||
    s.aligned + s.mismatch === 0 ||
    !s.factorDates ||
    s.factorDates > s.eligible ||
    s.exact + s.rounded + s.apart > s.factorDates
  )
    throw Error('incomplete reference counts')
  const filter = section.getByRole('combobox', { name: '查看范围' })
  const date = section.getByRole('combobox', { name: '交易日' })
  await filter.selectOption('diff')
  let checked = 0,
    reconciled = 0
  for (let i = 0; i < Math.min(s.different, 12); i++) {
    await date.selectOption({ index: i })
    const row = await section.evaluate(el => {
      const price = Array.from(el.querySelectorAll('.reference-metrics dd'), item =>
        Number(item.textContent),
      )
      const ratio = el.querySelector('.reference-ratio strong')?.textContent ?? ''
      const calendar = el.querySelector('.reference-reading h4')
      const selected = el.querySelectorAll('select')[1].value
      const result = el.querySelector('.reference-reading [data-change]')?.getAttribute('data-change')
      return {
        ok:
          calendar?.textContent === selected &&
          result === 'different' &&
          price.length === 3 &&
          price.every(Number.isFinite) &&
          price[0] > 0 &&
          price[1] > 0 &&
          price[0] !== price[1] &&
          Math.abs(price[0] - price[1] - price[2]) < 1e-7,
        agreed: /精确相同|到分后相同/.test(ratio),
      }
    })
    if (!row.ok) throw Error('day switch or subtraction failed')
    if (row.agreed) reconciled++
    checked++
  }
  await filter.selectOption('all')
  if ((await date.locator('option').count()) !== s.eligible) throw Error('wrong coverage')
  return { ...summary, checked, reconciled }
}

// Check the sums and independently derive each classification from what a
// reader actually sees, inside the page. Only counts leave the app.
export async function inspectPrecision(section: Locator, common: number, prices: number) {
  const pane = section.locator('details.precision')
  const choices = pane.getByRole('combobox', { name: '量额日期' })
  const select = pane.getByRole('combobox', { name: '量额筛选' })
  const toggle = pane.locator('summary')
  if (!(await pane.evaluate(el => el.hasAttribute('open')))) await toggle.press('Enter')
  if (!Number.isInteger(common) || common < 1 || common > 30) throw Error('precision coverage')
  await select.selectOption('all')
  if ((await choices.locator('option').count()) !== common) throw Error('date coverage')
  const totals = await pane.evaluate(el => {
    const read = (selector: string, size: number) => {
      const t = el.querySelector(selector)?.textContent
      const xs = t?.match(/\d+/g)?.map(Number)
      if (xs?.length !== size || xs.some(x => x > 30)) throw Error('invalid tally')
      return xs
    }
    const counts = (field: string) => {
      const [comparable, same, higher, lower, zero, missing, invalid, large, both, cut, round, neither] =
        read('.precision-tally[data-field=' + field + ']', 12)
      return {
        comparable,
        same,
        higher,
        lower,
        zero,
        missing,
        invalid,
        large,
        both,
        cut,
        round,
        neither,
      }
    }
    const [total, aligned] = read('.precision-count', 2)
    return {
      total,
      aligned,
      volume: counts('volume'),
      amount: counts('amount'),
      primary: read('.precision-range[data-field=primary]', 3),
      secondary: read('.precision-range[data-field=secondary]', 3),
    }
  })
  if (
    totals.total !== common ||
    totals.aligned !== prices ||
    totals.primary.reduce((a, b) => a + b, 0) !== common ||
    totals.secondary.reduce((a, b) => a + b, 0) !== common
  )
    throw Error('precision counts')
  const types = ['same', 'both', 'cut', 'round', 'neither', 'zero', 'invalid', 'missing'] as const
  const observed = { volume: { ...totals.volume }, amount: { ...totals.amount } }
  let aligned = 0
  for (let i = 0; i < common; i++) {
    await choices.selectOption({ index: i })
    const row = await pane.evaluate(el => {
      const item = el.querySelector('.precision-day')
      const menu = el.querySelector<HTMLSelectElement>('.precision-filter select:nth-of-type(1)')
      const date = el.querySelectorAll('select')[1]
      if (!item || menu?.value !== 'all' || item.querySelector('strong')?.textContent !== date.value)
        throw Error('day')
      function check(card: Element, index: number) {
        const units = (input: Element | null, places: number) => {
          const raw = input?.textContent?.replaceAll(',', '').replace(/ (?:千元|手|股|元)$/, '')
          if (raw === '缺项' || raw === '精度待核' || raw === '差额待核') return null
          if (!raw || !/^[−+]?\d+(?:\.\d+)?$/.test(raw)) throw Error('decimal')
          const [whole, end = ''] = raw.replace(/^[+−]/, '').split('.')
          if (end.length > places) throw Error('precision')
          return (raw.startsWith('−') ? -1n : 1n) * BigInt(whole + end.padEnd(places, '0'))
        }
        const [a, b] = card.querySelectorAll('dl > div')
        const x = units(a.querySelector('dd'), 2)
        const y = units(b.querySelector('dd'), index ? 5 : 2)
        if (
          (!index && x !== units(a.querySelector('dd:last-child'), 0)) ||
          y !== units(b.querySelector('dd:last-child'), index ? 2 : 0)
        )
          throw Error('conversion')
        const d = units(card.querySelector('.precision-delta'), index ? 2 : 0)
        const kind = card.getAttribute('data-outcome')
        if (x === null || y === null || x === 0n || y === 0n) {
          if (
            d !== null ||
            kind !==
              (x === null || y === null
                ? card.textContent?.includes('精度待核')
                  ? 'invalid'
                  : 'missing'
                : 'zero')
          )
            throw Error('absence')
          return { kind, direction: 0, large: false }
        }
        const cut = (y / 100n) * 100n === x,
          round = ((y + 50n) / 100n) * 100n === x
        if (
          d !== y - x ||
          kind !== (x === y ? 'same' : cut ? (round ? 'both' : 'cut') : round ? 'round' : 'neither')
        )
          throw Error('difference')
        return { kind, direction: y > x ? 1 : y < x ? -1 : 0, large: d >= 100n || d <= -100n }
      }
      const [volume, amount] = Array.from(item.querySelectorAll('.precision-card'), check)
      return { volume, amount, same: item.textContent?.includes('开高低收一致') }
    })
    if (row.same) aligned++
    for (const k of ['volume', 'amount'] as const) {
      const { kind, direction, large } = row[k]
      const type = types.find(x => x === kind)
      if (!type) throw Error('unknown category')
      const c = observed[k]
      c[type]--
      if (type === 'same' || direction) c.comparable--
      if (direction === 1) c.higher--
      if (direction === -1) c.lower--
      if (large) c.large--
    }
  }
  if (aligned !== prices || Object.values(observed).some(c => Object.values(c).some(n => n !== 0)))
    throw Error('precision discrepancy')
  await choices.selectOption({ index: 0 })
  await toggle.press('Enter')
  return totals
}
