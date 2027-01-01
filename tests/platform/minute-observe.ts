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

// Check the four price differences against the active chart. No observed
// prices, data, or exception bodies may escape the installed renderer.
export async function inspectOffsets(section: Locator) {
  const cursor = section.getByRole('slider', { name: '查看分钟' })
  const mark = section.getByRole('button', { name: '固定起点', exact: true })
  const clear = section.getByRole('button', { name: '清除起点', exact: true })
  const state = { positions: 0, compared: 0, absent: 0, lunch: 0, closed: 0, volumes: 0 }
  for (const [origin, slot] of [
    ['09:30', '0'],
    ['10:01', '31'],
    ['11:29', '119'],
    ['13:00', '120'],
    ['14:30', '210'],
    ['14:59', '239'],
    ['15:00', '240'],
  ] as const) {
    await cursor.fill(slot)
    await mark.press('Enter')
    const ok = await section.evaluate((el, origin) => {
      const text = (s: string) => el.querySelector(s)?.textContent ?? ''
      const first = text('.minute-offsets .minute-mark > span')
      const price = text('.minute-read b')
      return (
        text('.minute-read strong') === origin &&
        first.startsWith('起点 ' + origin) &&
        first.endsWith(price ? price + ' 元' : '缺行，未补价') &&
        el.querySelectorAll('.minute-offset').length === 4
      )
    }, origin)
    if (!ok) throw Error('Minute anchor')
    for (const wait of [1, 5, 15, 30]) {
      const d = new Date('2026-12-30T' + origin + ':00Z')
      d.setUTCMinutes(d.getUTCMinutes() + wait)
      const time = d.toISOString().slice(11, 16)
      const boundary = time > '15:00' ? 'day' : time > '11:29' && time < '13:00' ? 'lunch' : null
      const key = section.locator('.minute-offset[data-wait="' + wait + '"] button')
      if ((await key.textContent()) !== time || (await key.isDisabled()) !== !!boundary)
        throw Error('Minute target')
      if (!boundary) await key.press('Enter')
      const result = await section.evaluate(
        (el, { origin, time, boundary, wait }) => {
          const row = el.querySelector('.minute-offset[data-wait="' + wait + '"]')
          const value = row?.querySelector('.minute-offset-price b')?.textContent ?? ''
          const actual = row?.getAttribute('data-state')
          const volume = !!row?.querySelector('.minute-offset-volume')
          if (boundary)
            return boundary === actual && value === '—' && !volume ? { kind: boundary, volume } : null
          if (
            row?.getAttribute('data-current') !== 'true' ||
            el.querySelector('.minute-read strong')?.textContent !== time
          )
            return null
          const first = el.querySelector('.minute-offsets .minute-mark > span')?.textContent ?? ''
          if (!first.startsWith('起点 ' + origin)) return null
          const cents = (s: string) => {
            const clean = s.replaceAll(',', '').replace('−', '-')
            if (!/^[+\-]?\d+\.\d\d$/.test(clean)) return NaN
            return Number(clean.replace('.', ''))
          }
          const price = el.querySelector('.minute-read b')?.textContent ?? ''
          const match = first.match(/([\d,.]+) 元$/)
          const label = row.querySelector('.minute-offset-price span')?.textContent ?? ''
          if (price && !label.endsWith(' · ' + price)) return null
          if (!price || !match) {
            const expected = price ? 'origin' : match ? 'target' : 'absent'
            return actual === expected && !volume && value === '—' ? { kind: 'absent', volume } : null
          }
          const ok = actual === 'ready' && cents(price) - cents(match[1]!) === cents(value)
          return ok ? { kind: 'compared', volume } : null
        },
        { origin, time, boundary, wait },
      )
      if (!result) throw Error('Minute offset')
      if (result.kind === 'day') state.closed++
      else if (result.kind === 'lunch') state.lunch++
      else if (result.kind === 'compared') state.compared++
      else if (result.kind === 'absent') state.absent++
      else throw Error('Unexpected classification')
      state.volumes += Number(result.volume)
    }
    state.positions++
    await clear.press('Enter')
    if (await section.locator('.minute-offsets,[data-minute-anchor]').count())
      throw Error('Minute stale comparison')
  }
  if (
    state.closed !== 7 ||
    state.lunch !== 4 ||
    state.absent + state.compared !== 17 ||
    state.volumes > state.compared
  )
    throw Error('Offsets')
  await cursor.press('End')
  return state
}
