import { capitals, modes, waits, fees } from './cohortLedger'
import { box, button, choice, details, el, field, paragraph, yen } from './quarterElements'
import {
  closing,
  orderEffects,
  printAt,
  sharedBook,
  sharedOrders,
  stockNames,
  stockOf,
  type PoolTrace,
  type PoolStep,
  type PoolConfig,
} from './sharedBook'

const via: Record<string, string> = {
  phone: '仅手机',
  email: '仅邮件',
  both: '两路取早',
  team: '团队即时',
}
const stock = (key: string) => stockNames[stockOf(key)]
const shares = (n: number) => n.toLocaleString('zh-CN')
const money = (n: number) => yen(n) + ' 元'
const seconds = (at: number) => new Date((at + 34200) * 1000).toISOString().slice(11, 19)
const plain: Record<string, string> = {
  cash: '可用现金不足',
  shares: '可卖股数不足',
  accepted: '已冻结',
  waiting: '申请撤单',
  confirmed: '撤单确认',
  failed: '投递失败',
  unconfirmed: '无送达凭证',
  no_source: '团队未委托',
  complete: '全部成交',
  partial: '部分成交',
  unfilled: '未成交',
  idle: '没有有效委托',
  filled: '模拟成交',
  not_after_activation: '不晚于生效时刻',
  duplicate: '重复记录',
  stale: '记录已过时',
  halted: '停牌',
  outside_limit: '滑点后超出限价',
  no_lot: '不足一手',
  outside_band: '超出价格带',
  expired: '已到期',
}
function label(row: PoolStep) {
  const { key, kind, state } = row
  if (kind === 'opening') return '期初持仓'
  if (kind === 'close') return '收盘结转'
  if (kind === 'print') return '第 ' + key + ' 笔 · ' + stock(printAt(+key).stock) + ' · ' + plain[state]
  const p = sharedOrders.find(o => o.key === key)!
  const trade = p.side === 'buy' ? '买入' : '卖出'
  return key + ' ' + trade + stock(key) + ' · ' + plain[state]
}
function table(headers: string[], data: string[][], desc: string) {
  const root = el('table')
  root.setAttribute('aria-label', desc)
  const header = root.createTHead().insertRow()
  for (const title of headers) {
    const th = el('th', '', title)
    th.scope = 'col'
    header.append(th)
  }
  const body = root.createTBody()
  for (const [first, ...values] of data) {
    const row = body.insertRow()
    const th = el('th', '', first)
    th.scope = 'row'
    row.append(th)
    for (const cell of values) row.insertCell().textContent = cell
  }
  return root
}
function explanation(trace: PoolTrace, i: number) {
  const current = trace.rows[i]
  const { key, kind, state, at } = current
  const before = trace.rows[Math.max(0, i - 1)]
  const [cash, held, free] = before.money
  if (kind === 'opening')
    return '上个开市日已持有甲、乙各 10%，丙、丁各 30%。按每股 10 元起账。剩下的 20% 为现金。'
  if (kind === 'close')
    return trace.extra
      ? '甲还有隔夜股可卖。当天买入的部分要到下个开市日才能卖。'
      : '甲的隔夜股已经卖完。此时不能再卖一手，下个开市日可卖 ' + shares(trace.nextDay[0]) + ' 股。'
  if (kind === 'print') {
    const print = printAt(+key)
    const intro =
      seconds(print.event) +
      ' 出现，' +
      seconds(at) +
      ' 可用。原价 ' +
      money(print.price) +
      '，增量 ' +
      shares(print.volume) +
      ' 股。'
    if (state === 'duplicate')
      return '与上一条编号、内容相同。原始成交量已分配，本次不再使用，也不重复计费。'
    if (state === 'stale') return intro + '相隔超过 5 秒，整笔不用。'
    if (state === 'not_after_activation') return intro + '市场事件必须晚于委托生效时间。'
    if (state !== 'filled') return intro + plain[state] + '，不计成交。'
    const fills = current.trades.map(([k, n, px, cost]) => {
      const plan = sharedOrders.find(s => s.key === k)!
      return (
        k +
        (plan.cutoff <= at ? ' 等待撤单确认时' : '') +
        '成交 ' +
        shares(n) +
        ' 股，单价 ' +
        money(px) +
        '，新增费用 ' +
        money(cost) +
        '。'
      )
    })
    return intro + fills.join('')
  }
  const j = sharedOrders.findIndex(p => p.key === key)
  const p = sharedOrders[j],
    o = trace.orders[j]
  const qty = shares(o.size) + ' 股'
  if (kind === 'cancel')
    return (
      '收到撤单请求，' +
      shares(current.remaining[j]) +
      ' 股仍在等确认。这段时间仍可能成交，不能把占用的资金或股票提前给下一笔。'
    )
  if (kind === 'release') {
    const n = before.remaining[j]
    return (
      '释放剩余 ' +
      shares(n) +
      ' 股。' +
      (p.side === 'buy'
        ? '可用现金增加 ' + money(held - current.money[1]) + '，已扣的费用不会退回。'
        : stock(key) + '的可卖股数增加 ' + shares(n) + ' 股，已成交部分保留。')
    )
  }
  if (state === 'failed') return '所选渠道已确认投递失败。本次没有委托，不占资金或持仓。'
  if (state === 'unconfirmed') return '截止时未拿到所选渠道的送达凭证。不能把发出时间当成收件时间。'
  if (state === 'expired') return '等候结束时已到申请截止时间。没有新建委托，也不会补发。'
  if (state === 'no_source') return '即时团队未能申请，不能生成跟随委托。'
  const start = '计划 ' + qty + '，限价 ' + money(p.limit) + '。'
  if (p.side === 'buy') {
    const cost = p.limit * o.size + fees(p.limit * o.size, false)
    return (
      start +
      (state === 'cash'
        ? '含费需 ' +
          money(cost) +
          '，当时只可用 ' +
          money(free) +
          '，差 ' +
          money(cost - free) +
          '。整笔未通过，不自动重试。'
        : '含费冻结 ' +
          money(cost) +
          '。现金仍是 ' +
          money(cash) +
          '，其余申请只能用剩下的 ' +
          money(current.money[2]) +
          '。')
    )
  }
  const [inventory, today, reserved, can] = before.stocks[stockOf(p.key)]
  return (
    start +
    (state === 'shares'
      ? '持有 ' +
        shares(inventory) +
        ' 股，今天买入 ' +
        shares(today) +
        ' 股，另有 ' +
        shares(reserved) +
        ' 股已冻结。只可卖 ' +
        shares(can) +
        ' 股。'
      : '从 ' + shares(can) + ' 股可卖持仓中冻结 ' + qty + '，卖出款要等实际成交才可用。')
  )
}

function delivery(trace: PoolTrace, config: PoolConfig) {
  if (!config.wait) return paragraph('团队即时按原时刻申请，无需送达凭证。')
  const stamp = ([arrived, known]: (number | null)[]) =>
    known === null ? '未知' : arrived === null ? '失败 / ' + known : arrived + ' / ' + known
  const lines = sharedOrders.map((p, i) => {
    const o = trace.orders[i]
    const winner =
      o.via === 'both' ? '同秒' : o.via === 'phone' ? '手机' : o.via === 'email' ? '邮件' : ''
    return [
      p.key,
      stamp(p.phone),
      stamp(p.email),
      winner ? seconds(o.at) + ' ' + winner : plain[o.outcome],
    ]
  })
  return details(
    '全天凭证 · 何时允许申请？',
    paragraph(
      '手机和邮件分别列送达 / 获知，单位为距计划发出的秒数。本次' +
        via[config.channel] +
        '，送达后等 ' +
        config.wait +
        ' 分钟。两路都保留作对照，只有选中的渠道参与。',
    ),
    table(['计划', '手机', '邮件', '申请或原因'], lines, '两路提醒凭证与申请时刻'),
    paragraph('两路都能在同一秒申请时记「同秒」。能申请仍须检查资金或持仓，失败和未知分开记录。'),
  )
}

function compare(a: PoolTrace, b: PoolTrace) {
  const effects = [orderEffects(a), orderEffects(b)]
  const deltas = effects[0].map((n, i) => n - effects[1][i])
  if (deltas.reduce((s, n) => s + n, 0) !== a.profit - b.profit)
    throw new Error('配对结果与逐笔贡献不符')
  const changed = sharedOrders.flatMap((p, i) =>
    deltas[i] !== 0
      ? [[p.key, yen(effects[0][i], true), yen(effects[1][i], true), yen(deltas[i], true)]]
      : [],
  )
  const text = changed.length
    ? '只列成交贡献不同的委托。买入用收盘市值减成交金额，卖出顺序相反。每笔再减实际费用。'
    : '两种顺序下各笔贡献相同。等待时间或凭证不同，两笔可能错开申请，或者其中一笔已经过期。'
  const summary = box(
    'sb-result',
    field('甲先 · 当日损益', yen(a.profit, true)),
    field('乙先 · 当日损益', yen(b.profit, true)),
    field('甲先减乙先', yen(a.profit - b.profit, true)),
  )
  const info = box('sb-delta', paragraph(text))
  if (changed.length) info.append(table(['委托', '甲先', '乙先', '差额'], changed, '对照有差额的委托'))
  info.append(
    paragraph(
      '两边都按甲 ' +
        yen(closing[0]) +
        '、乙 ' +
        yen(closing[1]) +
        '、丙 ' +
        yen(closing[2]) +
        '、丁 ' +
        yen(closing[3]) +
        ' 元估值。期初持仓价格变动计入当日损益，配对时相抵。收盘价不参与盘中分配。',
    ),
  )
  return [summary, details('差额来自哪几笔？', info)] as const
}
function chart(root: HTMLCanvasElement, trace: PoolTrace, index: number) {
  const w = root.clientWidth,
    h = root.clientHeight
  if (!w || !h) return
  const scale = Math.min(window.devicePixelRatio || 1, 3)
  root.width = Math.round(w * scale)
  root.height = Math.round(h * scale)
  const ctx = root.getContext('2d')
  if (!ctx) return
  ctx.scale(scale, scale)
  const css = getComputedStyle(root)
  const color = (key: string) => css.getPropertyValue('--sb-' + key).trim()
  const step = w / trace.rows.length
  const visible = trace.rows.slice(0, index + 1)
  const peak = Math.max(...visible.map(r => r.money[0]))
  const height = (n: number) => ((h - 10) * n) / peak
  for (let j = 0; j < trace.rows.length; j++) {
    const x = j * step + step * 0.12
    const fillWidth = step * 0.76
    const m = visible[j]?.money
    if (!m) {
      ctx.fillStyle = color('future')
      ctx.fillRect(x, h - 3, fillWidth, 3)
      continue
    }
    ctx.fillStyle = color('ink')
    ctx.fillRect(x, h - height(m[2]), fillWidth, height(m[2]))
    if (m[1]) {
      ctx.fillStyle = color('gold')
      ctx.fillRect(x, h - height(m[0]), fillWidth, height(m[1]))
    }
    if (j === index) {
      ctx.beginPath()
      ctx.arc((j + 0.5) * step, 4, 3, 0, Math.PI * 2)
      ctx.fillStyle = color('mark')
      ctx.fill()
    }
  }
}
function orderProgress(trace: PoolTrace, step: number) {
  const before = trace.rows.slice(0, step + 1)
  const remaining = trace.rows[step].remaining
  const entries = sharedOrders.flatMap((p, j) => {
    const application = before.find(e => e.kind === 'apply' && e.key === p.key)
    if (!application) return []
    const accepted = application.state === 'accepted'
    const prints = before.flatMap(e => e.trades).filter(t => t[0] === p.key)
    const filled = prints.reduce((v, t) => v + t[1], 0)
    const interim = before.some(r => r.key === p.key && r.kind === 'cancel')
    const q = trace.orders[j].size
    const result =
      filled === q ? '已成' : remaining[j] ? (interim ? '待撤' : '有效') : filled ? '部分' : '未成'
    const state = accepted ? result : plain[application.state]
    return [
      [
        p.key + ' ' + (p.side === 'buy' ? '买' : '卖') + stock(p.key),
        shares(q),
        shares(filled),
        shares(remaining[j]),
        state,
      ],
    ]
  })
  return entries.length
    ? table(['委托', '计划', '已成', '待成', '状态'], entries, '截至此刻的委托')
    : paragraph('此刻尚未收到申请。')
}

export function mountShared(target: HTMLElement) {
  const config: PoolConfig = { capital: 200000, channel: 'both', wait: 1, first: 'A1' }
  const container = el('div', 'sb-root')
  const display = el('div', 'sb-content')
  const route = choice(
    '提醒渠道',
    modes,
    config.channel,
    v => via[v],
    next => {
      config.channel = next
      refresh()
    },
  )
  const channel = route.querySelector('select')!
  const controls = box(
    'sb-controls',
    choice(
      '虚构本金',
      capitals,
      config.capital,
      n => n / 10000 + ' 万元',
      n => {
        config.capital = n
        refresh()
      },
    ),
    route,
    choice(
      '送达后等待',
      waits,
      config.wait,
      n => (n ? n + ' 分钟' : '团队即时'),
      n => {
        config.wait = n
        refresh()
      },
    ),
    choice(
      '同秒先申请',
      ['A1', 'B1'] as const,
      config.first,
      n => (n === 'A1' ? '甲单 A1' : '乙单 B1'),
      n => {
        config.first = n
        refresh()
      },
    ),
  )
  const rules = details(
    '这一天如何计算？',
    paragraph(
      '2026 年 12 月 31 日的虚构账户。甲、乙两笔买单同时申请时，只调换它们的顺序。资金或可卖股数不足就整笔拒绝，释放后也不补单。',
    ),
    paragraph(
      '同一路送达加等待和拿到凭证的时刻取较晚者，再在选中渠道中择早。团队即时不等消息。撤单发出后继续冻结，直到收到确认。',
    ),
    paragraph(
      '每条增量最多分配 10%，向下取整手，按限价优先再按生效先后。成交要晚于生效，证据超过 5 秒不用。滑点买加 1 分，卖减 1 分。费用按每笔累计金额收取，部分成交不重复收取最低费。',
    ),
    paragraph(
      '图上每根柱是处理一次事件后的现金。柱宽不代表时间长度。今天新买入的股票在下一个开市日才能卖。全部数字仅供复算，不代表真实成交或未来收益。',
    ),
  )
  let canvas: HTMLCanvasElement | undefined
  let trace: PoolTrace
  let index = 0
  const repaint = () => {
    if (canvas) chart(canvas, trace, index)
  }
  const size = new ResizeObserver(repaint)
  const theme = new MutationObserver(repaint)
  const dark = window.matchMedia('(prefers-color-scheme: dark)')
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  dark.addEventListener('change', repaint)
  function refresh() {
    const preserve = trace?.rows[index]
    channel.disabled = !config.wait
    channel.value = config.wait ? config.channel : 'both'
    const opts: PoolConfig = { ...config, channel: config.wait ? config.channel : 'both' }
    const a = sharedBook({ ...opts, first: 'A1' })
    const b = sharedBook({ ...opts, first: 'B1' })
    trace = config.first === 'A1' ? a : b
    const rows = trace.rows
    const pick = rows.findIndex(r => r.kind === 'apply' && ['cash', 'shares'].includes(r.state))
    const same = preserve
      ? rows.findIndex(
          r =>
            r.kind === preserve.kind &&
            r.key === preserve.key &&
            (r.state === 'duplicate') === (preserve.state === 'duplicate'),
        )
      : -1
    const atTie = rows.findLastIndex(r => r.kind === 'apply' && ['A1', 'B1'].includes(r.key))
    index =
      preserve &&
      preserve.kind === 'apply' &&
      ['A1', 'B1'].includes(preserve.key) &&
      pick >= 0 &&
      ['A1', 'B1'].includes(rows[pick].key)
        ? pick
        : same >= 0
          ? same
          : pick >= 0
            ? pick
            : atTie
    const clock = el('span', 'sb-clock')
    const title = el('h4', 'sb-title')
    const reason = paragraph('', 'sb-reason')
    const status = box('sb-body', box('sb-label', clock, el('span', 'sub', '事件处理后')), title, reason)
    status.setAttribute('aria-live', 'polite')
    status.setAttribute('aria-atomic', 'true')
    const choose = el('select', 'sb-choose')
    choose.setAttribute('aria-label', '查看事件')
    for (const [i, row] of rows.entries()) {
      const option = el('option', '', seconds(row.at) + '　' + label(row))
      option.value = String(i)
      choose.append(option)
    }
    choose.addEventListener('change', () => move(+choose.value))
    const slider = el('input', 'sb-rail')
    slider.type = 'range'
    slider.min = '0'
    slider.max = String(rows.length - 1)
    slider.setAttribute('aria-label', '事件进度')
    slider.addEventListener('input', () => move(+slider.value))
    const prev = button('上一步', () => move(index - 1))
    const next = button('下一步', () => move(index + 1))
    const count = el('span', 'sub')
    const fast = box('sb-fast')
    for (const [name, when] of [
      ['首笔拦截', pick],
      ['申请撤单', rows.findIndex(r => r.kind === 'cancel')],
      [
        '撤单中成交',
        rows.findIndex(r => r.trades.some(([k]) => ['C2', 'A1'].includes(k) && r.at >= 180)),
      ],
      ['确认解冻', rows.findLastIndex(r => r.state === 'confirmed')],
      ['收盘', rows.length - 1],
    ] as const) {
      const jump = button(name, () => move(when))
      jump.disabled = when === -1
      fast.append(jump)
    }
    const summary = el('div', 'sb-sum')
    const holdings = el('div', 'sb-hold')
    const orderRows = el('div', 'sb-orders')
    size.disconnect()
    canvas = el('canvas', 'sb-chart')
    canvas.setAttribute('aria-hidden', 'true')
    canvas.addEventListener('click', event =>
      move(Math.floor((event.offsetX * rows.length) / (event.currentTarget as HTMLElement).clientWidth)),
    )
    const legend = box(
      'sb-legend',
      el('span', 'sb-ink', '可用'),
      el('span', 'sb-gold', '冻结'),
      el('span', 'sub', '每步现金 · 元'),
    )
    const focus = box(
      'sb-transaction',
      choose,
      status,
      box('sb-diagram', legend, canvas),
      box('sb-seek', prev, slider, next),
      box('sb-count', count, el('span', 'sub', '点击柱形或拖动切换')),
      fast,
    )
    const balance = box('sb-balance', summary, el('h4', 'sb-small', '持仓与可卖 · 股'), holdings)
    const compareEnd = box('sb-end', el('h4', 'sb-small', '收盘后对照 · 元'), ...compare(a, b))
    const orders = box('sb-tickets', el('h4', 'sb-small', '已处理的计划 · 股'), orderRows)
    display.replaceChildren(box('sb-grid', focus, balance), orders, compareEnd, delivery(trace, opts))
    size.observe(canvas)
    function move(i: number) {
      index = Math.max(0, Math.min(rows.length - 1, i))
      const row = rows[index]
      clock.textContent = seconds(row.at)
      title.textContent = label(row)
      reason.textContent = explanation(trace, index)
      choose.value = slider.value = String(index)
      count.textContent = '第 ' + (index + 1) + ' / ' + rows.length + ' 步'
      slider.setAttribute(
        'aria-valuetext',
        count.textContent + '，' + clock.textContent + '，' + title.textContent,
      )
      prev.disabled = !index
      next.disabled = index === rows.length - 1
      const [cash, held, free, cost] = row.money
      summary.replaceChildren(
        field('可用现金 · 元', yen(free)),
        field('已冻结', yen(held)),
        field('现金合计', yen(cash)),
        field('累计费用', yen(cost)),
      )
      holdings.replaceChildren(
        table(
          ['标的', '持有', '今买', '冻结', '可卖'],
          row.stocks.map((position, j) => [stockNames[j], ...position.map(shares)]),
          '当时持仓与可卖股数',
        ),
      )
      orderRows.replaceChildren(orderProgress(trace, index))
      repaint()
    }
    move(index)
  }
  target.replaceChildren(container)
  container.append(controls, display, rules)
  refresh()
  return () => {
    size.disconnect()
    theme.disconnect()
    dark.removeEventListener('change', repaint)
    container.remove()
  }
}
