import { type Statement, type Closing, type Value } from './quarterLedger'
import { box, button, dayText, el, field, paragraph, status, yen } from './quarterElements'

// The range and buttons expose all observations, including missing days, without a pointer.
export function timeline(
  days: string[],
  book: Statement,
  base: Statement | undefined,
  selected: string | null,
  trace: (day: string) => string[],
) {
  const rows = new Map(book.rows.map(r => [r.date, r]))
  const comparison = new Map(base?.rows.map(r => [r.date, r]))
  const values = (index: Map<string, Closing>, capital: number) => [
    0,
    ...days.map(d => {
      const v = index.get(d)?.equity
      return v == null ? null : v - capital
    }),
  ]
  const series = values(rows, book.capital)
  const control = base ? values(comparison, base.capital) : []
  const numbers = [...series, ...control].filter((v): v is number => v !== null)
  const top = Math.max(1, ...numbers),
    bottom = Math.min(0, ...numbers)
  const root = el('div', 'plot')
  const name = el('b', 'plot-title', '累计损益 · 元')
  const mark = el('span', 'mark')
  const graph = el('canvas', 'canvas')
  graph.setAttribute('aria-hidden', 'true')
  const range = el('input', 'range')
  range.type = 'range'
  range.min = '0'
  range.max = String(days.length)
  range.step = '1'
  range.value = String(
    selected === 'OPEN'
      ? 0
      : selected && days.includes(selected)
        ? days.indexOf(selected) + 1
        : days.length,
  )
  range.setAttribute('aria-label', '季度收盘位置')
  const prev = button('前一天', () => jump(-1), 'date')
  const next = button('后一天', () => jump(1), 'date')
  const info = box('point')
  info.setAttribute('aria-live', 'polite')
  info.setAttribute('aria-atomic', 'true')
  const legend = el('span', 'sub', base ? '实线为所选账户，虚线为基准' : '查看所选账户，缺净值处断开')
  root.append(
    box('head', name, legend),
    el(
      'span',
      'sub',
      '已记录的曲线范围　' + yen(Math.min(...numbers), true) + ' 至 ' + yen(Math.max(...numbers), true),
    ),
    graph,
    box(
      'axis',
      el('span', '', '期初'),
      ...[1, 2, 3].map(n => el('span', '', dayText(days[Math.round((n * days.length) / 3) - 1]))),
    ),
    range,
    box('step', prev, mark, next),
    info,
  )

  function draw() {
    const w = graph.clientWidth,
      h = graph.clientHeight
    if (!w || !h) return
    const scale = Math.min(devicePixelRatio || 1, 2)
    graph.width = Math.floor(w * scale)
    graph.height = Math.floor(h * scale)
    const ctx = graph.getContext('2d')
    if (!ctx) return
    ctx.scale(scale, scale)
    const css = getComputedStyle(graph)
    const color = (k: string) => css.getPropertyValue('--qr-' + k).trim()
    const x = (n: number) => 6 + (n * (w - 12)) / days.length
    const y = (v: number) => 14 + ((top - v) * (h - 28)) / (top - bottom)
    ctx.lineWidth = 1
    for (const value of new Set([bottom, top, 0])) {
      ctx.strokeStyle = color(value === 0 ? 'second' : 'line')
      ctx.setLineDash(value === 0 ? [2, 5] : [])
      ctx.beginPath()
      ctx.moveTo(5, y(value))
      ctx.lineTo(w - 5, y(value))
      ctx.stroke()
    }
    ctx.setLineDash([])
    const selected = Number(range.value)
    ctx.strokeStyle = color('text')
    ctx.setLineDash([2, 4])
    ctx.beginPath()
    ctx.moveTo(x(selected), 4)
    ctx.lineTo(x(selected), h - 4)
    ctx.stroke()
    function path(c: CanvasRenderingContext2D, points: Value[], tint: string, compare: boolean) {
      c.strokeStyle = tint
      c.fillStyle = tint
      c.lineWidth = compare ? 1.7 : 2.5
      c.setLineDash(compare ? [5, 4] : [])
      c.lineJoin = 'round'
      let active = false
      c.beginPath()
      points.forEach((value, i) => {
        if (value === null) {
          active = false
          return
        }
        if (active) c.lineTo(x(i), y(value))
        else c.moveTo(x(i), y(value))
        active = true
      })
      c.stroke()
      points.forEach((value, i) => {
        if (value === null || (i !== selected && (points[i - 1] != null || points[i + 1] != null)))
          return
        c.beginPath()
        c.arc(x(i), y(value), i === selected ? 4 : 2, 0, Math.PI * 2)
        c.fill()
      })
    }
    if (control.length) path(ctx, control, color('second'), true)
    path(ctx, series, color('accent'), false)
  }
  function refresh() {
    const i = Number(range.value)
    prev.disabled = i === 0
    next.disabled = i === days.length
    const day = i ? days[i - 1] : 'OPEN'
    const row = rows.get(day)
    const label = !i
      ? '期初本金'
      : !row
        ? '记录缺失'
        : row.outcome
          ? status[row.outcome]
          : row.plans === 0
            ? '无计划'
            : row.plans === null
              ? '计划数待核'
              : row.filled + ' / ' + row.plans + ' 有成交'
    const stamp = (i ? day : '期初') + ' · ' + label
    mark.textContent = stamp
    range.setAttribute('aria-valuetext', stamp + '，累计损益 ' + yen(series[i], true) + ' 元')
    info.replaceChildren(
      field('累计损益', yen(series[i], true)),
      field('净资产', yen(i ? (row?.equity ?? null) : book.capital)),
      field('持仓市值', yen(row?.holding ?? null)),
      field('当日交易费', yen(row?.fees ?? null)),
    )
    if (row?.shares !== undefined)
      info.append(
        paragraph(
          '持有 ' + row.shares.toLocaleString('zh-CN') + ' 股，现金 ' + yen(row.cash ?? null) + ' 元。',
        ),
      )
    if (base) info.append(paragraph('基准当日累计损益 ' + yen(control[i], true) + ' 元。'))
    for (const line of trace(day)) info.append(paragraph(line))
    draw()
  }
  function jump(delta: number) {
    range.value = String(Number(range.value) + delta)
    refresh()
  }
  range.addEventListener('input', refresh)
  function pick(e: PointerEvent) {
    const rect = graph.getBoundingClientRect()
    if (rect.width <= 12) return
    range.value = String(Math.round(((e.clientX - rect.left - 6) * days.length) / (rect.width - 12)))
    refresh()
  }
  graph.addEventListener('pointerdown', e => {
    if (e.button !== 0) return
    graph.setPointerCapture(e.pointerId)
    pick(e)
  })
  graph.addEventListener('pointermove', e => {
    if (graph.hasPointerCapture(e.pointerId)) pick(e)
  })
  const size = new ResizeObserver(draw)
  size.observe(graph)
  const theme = matchMedia('(prefers-color-scheme: dark)')
  theme.addEventListener('change', draw)
  const changes = new MutationObserver(draw)
  changes.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme', 'class'],
  })
  refresh()
  return {
    root,
    go: (day: string) => {
      if (days.includes(day)) {
        range.value = String(days.indexOf(day) + 1)
        refresh()
      }
    },
    clear: () => {
      size.disconnect()
      changes.disconnect()
      theme.removeEventListener('change', draw)
      graph.width = 0
      info.replaceChildren()
    },
  }
}
