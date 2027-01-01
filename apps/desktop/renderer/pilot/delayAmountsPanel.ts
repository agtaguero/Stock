import type { Entry } from './cohortInput'
import { capitals, modes, waits, type Principal, type Mode, type Trace } from './cohortLedger'
import { compareAmounts, parts, type Part, type Comparison } from './delayAmounts'
import { box, button, choice, details, el, paragraph, title, yen } from './quarterElements'
import { line, original, outcome } from './channelView'
import { priceDelta } from './personalActions'

const via = { ...original, both: '两路取早' }
const names = { carry: '期初持股', price: '同量价差', extra: '其余股数', fees: '费用影响' }
const duration = (v: number) => (v ? v + ' 分钟' : '原队')
const pairs = waits.flatMap(a => waits.filter(b => b > a).map(b => duration(b) + ' − ' + duration(a)))
const signed = (n: number | null) => (n === null ? '待核' : yen(n, true))
const count = (n: number) => (n < 0 ? '−' : n ? '+' : '') + Math.abs(n).toLocaleString('zh-CN') + ' 股'

function bars(values: Record<Part, number | null>) {
  const group = box('dg-bars')
  const max = Math.max(1, ...parts.map(k => Math.abs(values[k] ?? 0)))
  for (const k of parts) {
    const x = values[k]
    const track = box('dg-track')
    track.setAttribute('aria-hidden', 'true')
    for (const sign of [-1, 1]) {
      const meter = el('meter')
      meter.min = 0
      meter.max = max
      meter.value = Math.max(0, (x ?? 0) * sign)
      track.append(meter)
    }
    const item = box('dg-part', el('span', 'sub', names[k]), track, el('b', '', signed(x)))
    item.dataset.sign = x === null ? 'missing' : x < 0 ? 'negative' : x > 0 ? 'positive' : 'zero'
    group.append(item)
  }
  return group
}

function overview(c: Comparison) {
  const { summary: s, rows } = c.data
  const headline = box('dg-head', title('期末估值差 · 元'), el('strong', 'dg-edge', signed(s.edge)))
  headline.setAttribute('role', 'status')
  headline.dataset.negative = String(s.edge !== null && s.edge < 0)
  const card = box(
    'ch-summary',
    headline,
    paragraph(duration(c.late) + ' 减 ' + duration(c.early) + '　·　' + rows.length + ' 份计划'),
    bars(s.parts),
    box(
      'dg-check',
      line('现金差', signed(s.cash)),
      line('持仓市值差', signed(s.stock)),
      line('期末股数差', count(s.shares)),
    ),
    paragraph('正数表示后档较高。每张图单独定标，向左为负。费用已扣，持仓按收盘估值。'),
  )
  if (s.missing)
    card.append(
      paragraph(
        s.missing + ' 次变化待核，暂不选最大增减。收盘缺失时，能核对的分项仍列出。',
        'ch-callout',
      ),
    )
  card.append(
    details(
      '对照两份期末账目',
      line('前档 · ' + duration(c.early), yen(c.left.final)),
      line('后档 · ' + duration(c.late), yen(c.right.final)),
      line('费用 · 前档 / 后档', yen(c.left.fees) + ' / ' + yen(c.right.fees)),
      paragraph(
        '每档单独结转现金和持股。原队按自己的时间起算，不等提醒。延迟档按送达和获证时间试算，不读取查看手记或本人决定。',
      ),
      paragraph(
        '每次先算期初持股差随收盘价变动的影响。当天按成交顺序取两边相同股数比价，再按收盘价核对余量，最后加上前档费用减后档费用。四项合计等于估值差的变化。',
      ),
      paragraph('这里只解释本批模拟。多次比较会复用同一份资料，不能据此选择等待时间。'),
    ),
  )
  return card
}

function fill(t: Trace, label: string) {
  const card = outcome(t, label, true)
  if (t.filled && t.notional) {
    const avg = (priceDelta(t.notional, t.filled, 0, 1) / 1000).toFixed(3)
    card.querySelector('details')?.before(paragraph('均价 ' + avg + ' 元 · 未含费'))
  }
  return card
}
function day(c: Comparison, p: Entry, i: number) {
  const r = c.data.rows[i]
  const first = c.left.rows[i],
    second = c.right.rows[i]
  const h = box(
    'ch-head',
    title(p.id + ' · ' + p.day + ' · ' + (p.side === 'buy' ? '买入' : '卖出')),
    el('strong', 'dg-change', signed(r.change)),
  )
  h.setAttribute('role', 'status')
  h.dataset.negative = String(r.change !== null && r.change < 0)
  const root = box(
    'ch-case',
    h,
    paragraph('本次变化 · 元　/　累计差 ' + signed(r.edge)),
    bars(r),
    box(
      'dg-check',
      line('期初持股差', count(r.opening)),
      line('同量比较', r.common.toLocaleString('zh-CN') + ' 股'),
      line('成交量差', count(r.difference)),
      line('本次收盘', p.close === null ? '待核' : yen(p.close) + ' 元'),
    ),
  )
  if (r.change === null) root.append(paragraph('相邻估值不齐全，不能把缺失记为零。', 'ch-callout'))
  else if (!first.filled && !second.filled && r.change)
    root.append(paragraph('两档都没成交。今天的差额变化全部来自期初持股差。', 'ch-callout'))
  root.append(
    box(
      'ch-pair',
      fill(first, '前档 · ' + duration(c.early)),
      fill(second, '后档 · ' + duration(c.late)),
    ),
  )
  return root
}

export function amountsPanel(entries: Entry[], initial: Principal) {
  const root = box('dg-panel')
  const stage = box('ch-stage')
  const left = box('ch-left')
  const right = box('ch-detail')
  const detail = box('dg-day')
  let capital = initial,
    mode: Mode = 'both',
    pair = 0,
    index = 0
  let runs: Comparison[] = []
  const options = box(
    'ch-options',
    choice(
      '收件方式',
      modes,
      mode,
      x => via[x],
      x => {
        mode = x
        refresh()
      },
    ),
    choice(
      '虚拟本金',
      capitals,
      capital,
      x => x / 10000 + ' 万元',
      x => {
        capital = x
        refresh()
      },
    ),
    choice(
      '后档减前档',
      pairs.map((_, i) => i),
      pair,
      i => pairs[i],
      x => {
        pair = x
        draw()
      },
    ),
  )
  const days = choice(
    '按日拆开',
    entries.map((_, i) => i),
    0,
    i => entries[i].id + ' · ' + entries[i].day.slice(5),
    i => select(i),
  )
  const picker = days.querySelector('select')!
  const prev = button('上一份', () => select(index - 1))
  const next = button('下一份', () => select(index + 1))
  const marks = box('dg-marks')
  right.append(box('ch-pick', prev, days, next), marks, detail)
  root.append(options, stage)
  const all = box('dg-list')
  function select(i: number, focus = false) {
    if (!runs.length || i < 0 || i >= entries.length) return
    index = i
    prev.disabled = i === 0
    next.disabled = i === entries.length - 1
    picker.value = String(i)
    detail.replaceChildren(day(runs[pair], entries[i], i))
    Array.from(all.children).forEach((el, j) => el.setAttribute('aria-pressed', String(j === i)))
    if (focus) {
      picker.focus({ preventScroll: true })
      right.scrollIntoView({ block: 'start' })
    }
  }
  function draw() {
    if (!runs.length) return
    const c = runs[pair]
    const { rows, summary: s } = c.data
    all.replaceChildren()
    marks.replaceChildren()
    for (const [id, label] of [
      [s.worst, '最大减少'],
      [s.best, '最大增加'],
    ] as const) {
      if (!id) continue
      const i = rows.findIndex(r => r.id === id)
      const jump = button(label + ' ' + id + '　' + signed(rows[i].change), () => select(i), 'dg-jump')
      marks.append(jump)
    }
    rows.forEach((r, i) => {
      const b = button('', () => select(i, true), 'dg-row')
      b.append(el('span', '', r.id), el('span', '', signed(r.change)), el('span', '', signed(r.edge)))
      b.setAttribute('aria-label', r.id + ' 本次变化 ' + signed(r.change) + ' 累计差 ' + signed(r.edge))
      all.append(b)
    })
    left.replaceChildren(
      overview(c),
      details(
        '逐日变化与累计差 · ' + rows.length + ' 份',
        paragraph('依次列出编号、本次变化、累计差。点一行看两边的模拟成交。'),
        all,
      ),
    )
    stage.replaceChildren(left, right)
    select(index)
  }
  function refresh() {
    try {
      runs = compareAmounts(entries, capital, mode)
    } catch {
      runs = []
      stage.replaceChildren(paragraph('金额或持仓无法复核。请核对两份文件或调低虚拟本金。'))
      return
    }
    draw()
  }
  refresh()
  return root
}
