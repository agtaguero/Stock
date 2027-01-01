import { pacedWindows } from './basis-windows.mjs'

import { homeFailureCategory } from '../../packages/contracts/online.ts'

// Stop at a visible failure instead of waiting for a success-only selector.
// Return only allowlisted codes. Never inspect text, stack traces or values.
export async function waitForComparison(box, panel) {
  const alert = box.getByRole('alert').first()
  await panel.or(alert).first().waitFor({ state: 'visible', timeout: 22000 })
  if (await alert.isVisible()) return homeFailureCategory(await alert.getAttribute('data-quote-issue'))
  if (!(await panel.isVisible())) throw Error('comparison disappeared')
  return null
}

// Inspect rendered labels and bands. Values stay in the app, including on failures.
export async function inspectBasis(modal, venue) {
  const choose = modal.getByRole('combobox', { name: '后一开市日' })
  const box = modal.locator('.paired-box')
  const panel = modal.getByRole('region', { name: '两家前复权对照' })
  const results = []
  for await (const [i, [start, end]] of pacedWindows(venue)) {
    let stage = 'choose'
    let category = 'page-check'
    try {
      await choose.selectOption(end)
      const days = await modal.locator('.ratio-day > b').allTextContents()
      if (days.length !== 2 || days[0] !== start || days[1] !== end || (await panel.count()))
        throw Error('unexpected window')
      stage = 'disclosure'
      const note = await box.locator('p').first().textContent()
      if (!note.includes(start + ' 至 ' + end) || !note.includes('api.ashareapi.com'))
        throw Error('missing disclosure')
      stage = 'submit'
      await box.locator(':scope > summary').click()
      await box.getByRole('button', { name: '查询这两天的前复权', exact: true }).click()
      stage = 'waiting'
      const failure = await waitForComparison(box, panel)
      if (failure !== null) {
        stage = 'alert'
        category = failure
        throw Error('comparison stopped')
      }
      stage = 'coverage'
      const counts = (await panel.locator('.paired-counts > *').allTextContents())
        .slice(1)
        .map(s => Number(/ ([0-8])$/.exec(s)?.[1]))
      const secondary = /，([0-8]) 项相同。另有 ([0-8]) 项与原价相同/.exec(
        await panel.locator('p').first().innerText(),
      )
      if (counts.length !== 4 || counts.reduce((a, b) => a + b, 0) !== 8 || !secondary)
        throw Error('invalid coverage')
      stage = 'fields'
      const bands = ['equal', 'half', 'one', 'larger']
      const tally = [0, 0, 0, 0]
      for (const date of [end, start]) {
        const tab = panel.getByRole('button', { name: date, exact: true })
        await tab.click()
        const entries = await panel.locator('article').evaluateAll(cards =>
          cards.map(c => {
            const values = c.querySelectorAll('dd')
            return values.length === 3 && Array.from(values).every(v => v.textContent.trim().length > 0)
              ? c.querySelector('[data-band]')?.getAttribute('data-band')
              : null
          }),
        )
        if ((await tab.getAttribute('aria-pressed')) !== 'true' || entries.length !== 4)
          throw Error('date not selected')
        for (const band of entries) {
          const n = bands.indexOf(band)
          if (n < 0) throw Error('missing price comparison')
          tally[n]++
        }
      }
      if (tally.some((n, i) => counts[i] !== n)) throw Error('inconsistent fields')
      stage = 'association'
      const requestOnly = (await panel.innerText()).includes('按请求关联，未回显代码')
      const warning = !!(await panel.locator('.daily-alert').count())
      results.push({ counts: [...counts, ...secondary.slice(1).map(Number)], requestOnly, warning })
    } catch {
      console.error('Two-day comparison stopped', i + 1, stage, category)
      throw Error('No verified daily comparison')
    }
    console.log('Two-day comparison checked', i + 1)
  }
  return results
}
