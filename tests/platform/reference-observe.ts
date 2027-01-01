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
