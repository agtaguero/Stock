import type { Locator } from '@playwright/test'

// Recompute endpoint changes from the *displayed* yuan amounts in the renderer.
// Only counts cross back to the installation check, never dates or prices.
export async function inspectInterval(board: Locator, codes: string[]) {
  const area = board.locator('.wi-review')
  await area.locator('summary').press('Enter')
  await area.getByRole('button', { name: /^全部 \d+ 日$/ }).click()
  const cursor = area.getByRole('slider', { name: '区间对照日' })
  const result = []
  for (const key of ['Home', 'End']) {
    await cursor.press(key)
    const item = await area.evaluate(
      (el, { codes, first }) => {
        const select = Array.from(el.querySelectorAll('select'))
        const slider = el.querySelector<HTMLInputElement>('input[type=range]')
        const days = Number(slider?.max) + 1
        const datePattern = /^\d{4}-\d\d-\d\d$/
        const dates = [
          select[0]?.selectedOptions[0]?.textContent ?? '',
          select[1]?.selectedOptions[0]?.textContent ?? '',
        ]
        if (
          !slider ||
          !Number.isInteger(days) ||
          days < 2 ||
          days > 30 ||
          slider.min !== '0' ||
          Number(slider.value) !== (first ? 0 : days - 1) ||
          select.length !== 2 ||
          select.some(s => s.options.length !== days - 1) ||
          !dates.every(d => datePattern.test(d)) ||
          dates[0] >= dates[1] ||
          !slider.getAttribute('aria-valuetext')?.startsWith(dates[first ? 0 : 1])
        )
          return null
        let paired = 0,
          gaps = 0
        const rows = el.querySelectorAll('.wi-row')
        if (rows.length !== codes.length || rows.length < 1 || rows.length > 5) return null
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i]
          if (row.querySelector('.wi-code b')?.textContent !== codes[i]) return null
          const [a, b] = Array.from(
            row.querySelectorAll('.wi-result span'),
            n => n.textContent?.slice(2) ?? '',
          )
          const caption = row.querySelector('.wi-trend span:last-child')?.textContent ?? ''
          if (!a || !b || caption.split(' · ')[0] !== '对照日 ' + (first ? a : b)) return null
          const gapText = row.querySelector('.wi-code span:last-child')?.textContent ?? ''
          const missing = gapText === '区间齐全' ? 0 : Number(/^区间缺 (\d+) 日$/.exec(gapText)?.[1])
          if (!Number.isInteger(missing) || missing < 0 || missing > days) return null
          gaps += missing
          const plot = row.querySelector('.wi-plot')
          if (
            a === '缺价'
              ? !!plot
              : !plot ||
                plot.querySelectorAll('.wi-miss').length !== missing ||
                plot.querySelectorAll('.wi-up,.wi-down,.wi-flat').length !== days - missing
          )
            return null
          const display = row.querySelector('.wi-change')?.textContent ?? ''
          if (a === '缺价' || b === '缺价') {
            if (display !== (a === b ? '两端缺价' : a === '缺价' ? '起点缺价' : '终点缺价')) return null
            continue
          }
          const raw = [a, b].map(v => v.replaceAll(',', '').slice(0, -2))
          if (!raw.every(v => /^\d+\.\d\d$/.test(v))) return null
          const [x, y] = raw.map(v => BigInt(v.replace('.', '')))
          if (x <= 0n || y <= 0n) return null
          const diff = (x > y ? x - y : y - x) * 10000n
          const basis = diff / x + (2n * (diff % x) >= x ? 1n : 0n)
          const shown =
            basis === 0n && x !== y
              ? (x > y ? '跌' : '涨') + '幅不足 0.01%'
              : (x > y ? '−' : x < y ? '+' : '') +
                String(basis / 100n) +
                '.' +
                String(basis % 100n).padStart(2, '0') +
                '%'
          if (display.replaceAll(',', '') !== shown) return null
          paired++
        }
        if (
          !el
            .querySelector('.wi-stats')
            ?.textContent?.includes('两端可比 ' + paired + ' / ' + codes.length + ' 只')
        )
          return null
        return { days, paired, gaps }
      },
      { codes, first: key === 'Home' },
    )
    if (!item) throw Error('interval not verified')
    result.push(item)
  }
  if (JSON.stringify(result[0]) !== JSON.stringify(result[1]))
    throw Error('moving cursor changed the interval')
  await area.locator('summary').press('Enter')
  await cursor.waitFor({ state: 'detached' })
  return result[0]
}
