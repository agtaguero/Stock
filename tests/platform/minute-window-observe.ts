import type { Locator } from '@playwright/test'

// No price, date, quantity or query leaves the renderer. The oracle uses only
// the values displayed in each minute's detail, never the range calculator.
export async function inspectMinuteWindows(section: Locator) {
  const key = (name: string) => section.getByRole('button', { name, exact: true })
  const slider = section.getByRole('slider', { name: '查看分钟' })
  const summary = section.locator('.minute-interval > summary')
  const counts = {
    ranges: 0,
    slots: 0,
    visible: 0,
    paired: 0,
    volumes: 0,
    lunch: 0,
    drops: 0,
    reversed: 0,
  }
  for (const [anchor, target] of [
    [40, 67],
    [125, 118],
    [176, 181],
    [32, 36],
    [240, 238],
  ] as const) {
    await slider.fill(String(anchor))
    await key('固定起点').press('Enter')
    await summary.press('Enter')
    await section.getByRole('combobox', { name: '区间终点分钟' }).selectOption(String(target))
    const checked = await section.evaluate(
      async (root, { anchor, target }) => {
        const first = Math.min(anchor, target),
          last = Math.max(anchor, target)
        const length = last - first + 1
        const clock = (i: number) => {
          const minutes = i + (i < 120 ? 570 : 660)
          return [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':')
        }
        const text = (s: string, el: Element = root) => el.querySelector(s)?.textContent ?? ''
        const line = root.querySelector<HTMLInputElement>('input[aria-label="查看分钟"]')
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
        if (!line || !set || Number(line.value) !== target) return null
        const amount = (value: string, unit: string) => {
          if (!value.endsWith(unit)) throw Error('unit')
          const raw = value.slice(0, value.length - unit.length).replaceAll(',', '')
          if (!(unit === ' 股' ? /^\d+$/ : /^\d+\.\d\d$/).test(raw)) throw Error('format')
          return BigInt(raw.replace('.', ''))
        }
        const visible: { i: number; shares: bigint; fen: bigint; close: bigint }[] = []
        let valid = 0,
          drops = 0
        const lunch = Number(first < 120 && last >= 120)
        for (let i = first; i <= last; i++) {
          set.call(line, String(i))
          line.dispatchEvent(new Event('input', { bubbles: true }))
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
          if (text('.minute-read strong') !== clock(i)) return null
          const close = text('.minute-read b')
          if (!close) {
            if (!text('.minute-read').includes('缺少这个分钟')) return null
            continue
          }
          const totals = root.querySelectorAll('.minute-totals > div:first-child dd')
          const shares = amount(totals[0]?.textContent ?? '', ' 股')
          const fen = amount(totals[1]?.textContent ?? '', ' 元')
          const previous = visible.at(-1)
          if (previous) {
            if (shares < previous.shares || fen < previous.fen) drops++
            else if (previous.i === i - 1 && i !== 120) valid++
          }
          visible.push({ i, shares, fen, close: amount(close, '') })
        }
        const details = root.querySelector('.minute-interval')
        if (!details || !details.hasAttribute('open')) return null
        const label = text('summary', details)
        const a = visible.find(p => p.i === first),
          b = visible.find(p => p.i === last)
        const high = visible.reduce<typeof a>(
          (best, p) => (!best || p.close > best.close ? p : best),
          undefined,
        )
        const low = visible.reduce<typeof a>(
          (best, p) => (!best || p.close < best.close ? p : best),
          undefined,
        )
        if (
          !label.includes(clock(first) + ' 至 ' + clock(last)) ||
          label.includes('倒选') !== anchor > target ||
          !label.includes('终点已固定') ||
          !text('.minute-interval-extent').includes(
            '钟表相隔 ' +
              (last - first + 90 * lunch) +
              ' 分钟 · 可见收盘 ' +
              visible.length +
              ' / ' +
              length +
              ' 格',
          )
        )
          return null
        const cards = details.querySelectorAll('.minute-interval-prices > div')
        if (cards.length !== 4) return null
        for (const [index, point] of [a, b, high, low].entries()) {
          const card = cards[index]!
          if (!point) {
            if (text('dd', card) !== (index < 2 ? '缺格，未补价' : '无可见收盘')) return null
          } else if (
            !text('dt', card).includes(clock(point.i)) ||
            amount(text('b', card), ' 元') !== point.close
          )
            return null
        }
        if (a && b) {
          const diff = b.close - a.close
          const value = text('summary strong', details).replace(/^末减首 /, '')
          if (
            !value.startsWith(diff > 0n ? '+' : diff < 0n ? '−' : '0.') ||
            amount(value.replace(/^[+−]/, ''), ' 元') !== (diff < 0n ? -diff : diff)
          )
            return null
        } else if (!label.includes('价差不可算')) return null
        const expected = last - first - lunch
        const status = text('.minute-interval-volume')
        if (!status.includes('相邻增量 ' + valid + ' / ' + expected + ' 段')) return null
        const fields = details.querySelectorAll('.minute-interval-volume b')
        const volumes = Number(!lunch && !!a && !!b && valid === expected)
        if (volumes && a && b) {
          if (
            fields.length !== 2 ||
            amount(fields[0]!.textContent ?? '', ' 股') !== b.shares - a.shares ||
            amount(fields[1]!.textContent ?? '', ' 元') !== b.fen - a.fen
          )
            return null
        } else if (
          fields.length !== 1 ||
          !status.includes('区间量额未算') ||
          status.includes('跨午休') !== !!lunch ||
          (length > visible.length && !status.includes('缺 ' + (length - visible.length) + ' 格')) ||
          (drops && !status.includes('累计回退 ' + drops + ' 次'))
        )
          return null
        return {
          visible: visible.length,
          paired: Number(!!a && !!b),
          volumes,
          drops,
          lunch,
          slots: length,
        }
      },
      { anchor, target },
    )
    if (!checked) throw Error('Minute interval')
    await key('回到终点').press('Enter')
    if ((await slider.inputValue()) !== String(target)) throw Error('Minute endpoint')
    await key('清除起点').press('Enter')
    if (await section.locator('.minute-interval,[data-minute-band],[data-minute-target]').count())
      throw Error('Minute reset')
    counts.ranges++
    counts.reversed += Number(anchor > target)
    for (const k of ['visible', 'paired', 'volumes', 'drops', 'lunch', 'slots'] as const)
      counts[k] += checked[k]
  }
  await slider.press('End')
  return counts
}
