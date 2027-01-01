import type { Locator } from '@playwright/test'

// A lazy panel may still be mounting. allTextContents() alone would
// silently select the newest date when the option list wasn't attached.
export async function selectArchivedDay(section: Locator, day: string) {
  const days = section.getByRole('combobox', { name: '分时交易日' })
  const options = days.locator('option')
  await options.first().waitFor({ state: 'attached', timeout: 12000 })
  const available = await options.allTextContents()
  const fixed = available.includes(day)
  const chosen = fixed ? day : available[0]
  if (!chosen || !/^\d{4}-\d\d-\d\d$/.test(chosen)) throw Error('Missing archive date')
  await days.selectOption(chosen)
  if ((await days.inputValue()) !== chosen) throw Error('Archive date changed')
  return fixed
}

// Keep the numbers inside the installed browser. Only classification counts
// and equalities reach the log, even when the check fails.
export async function inspectMinutes(section: Locator) {
  const status = await section.evaluate(el => {
    const header = el.querySelector('.minute-result')
    const status = header?.textContent || ''
    const m = status.match(/(\d+) \/ 241 格/)
    const count = m ? Number(m[1]) : 0
    const sampled = Number(status.match(/采样 (\d+)/)?.[1] || 0)
    const missing = Number(status.match(/缺 (\d+) ·/)?.[1] ?? -1)
    const drops = Number(status.match(/累计回退 (\d+)/)?.[1] ?? -1)
    const aligned =
      header?.querySelector('strong')?.textContent?.slice(0, 10) === el.querySelector('select')?.value
    const values = Array.from(el.querySelectorAll('tbody tr'))
    const match = values.map(v => {
      const [a, b, d] = Array.from(v.querySelectorAll('td'), cell =>
        Number(cell.textContent?.replaceAll(',', '')),
      )
      const tag = v.getAttribute('data-state')
      return tag === 'missing'
        ? 0
        : tag === 'same' && a === b && d === 0
          ? 1
          : tag === 'different' && a !== b && Math.abs(a - b - d) < 0.0001
            ? 2
            : -1
    })
    const problem = !!el.querySelector('[role="alert"]')
    const svg = el.querySelector('svg')
    const canRead = !!svg && svg.getBoundingClientRect().width > 0 && !!svg.querySelector('circle')
    return {
      aligned,
      unconfirmed: status.includes('分钟源未回显代码'),
      count,
      sampled,
      missing,
      drops,
      match,
      problem,
      canRead,
    }
  })
  const { aligned, count, sampled, missing, drops, match, problem, canRead } = status
  if (
    !aligned ||
    count < 1 ||
    missing < 0 ||
    count + missing !== 241 ||
    drops < 0 ||
    sampled > count ||
    match.length !== 6 ||
    match.includes(-1) ||
    problem ||
    !canRead ||
    match[3] !== 1 ||
    match[4] !== 1
  )
    throw Error('unverified archive')
  const step = section.getByRole('slider', { name: '查看分钟' })
  const first = await step.inputValue()
  const at = async (t: string) => (await section.locator('.minute-read strong').textContent()) === t
  if (first !== '240' || !(await at('15:00'))) throw Error('last selection')
  await section.getByRole('button', { name: '午后', exact: true }).press('Enter')
  if (!(await at('13:00'))) throw Error('afternoon')
  await step.press('ArrowLeft')
  if (!(await at('11:29'))) throw Error('morning')
  await step.press('Home')
  if (!(await at('09:30'))) throw Error('open')
  await step.press('End')
  if (!(await at('15:00'))) throw Error('close')
  return { ...status, stepped: 5 }
}
