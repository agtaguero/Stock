import { outcomes } from './cohortLedger'
import {
  calendar,
  names,
  outlay,
  report,
  type Book,
  type Costs,
  type Message,
  type Review,
  type Summary,
  type Value,
} from './quarterLedger'
import {
  box,
  button,
  choice,
  dayText,
  details,
  el,
  field,
  paragraph,
  pct,
  peakLabel,
  positionLabel,
  status,
  title,
  yen,
} from './quarterElements'
import { timeline } from './quarterPlot'

function orderNotes(review: Review, key: Book, day: string) {
  if (!review.signals || !review.orders || !['B', 'B1', 'B5', 'B15', 'B30'].includes(key)) return []
  const i = review.signals.findIndex(x => x.day === day)
  if (i < 0) return []
  const plan = review.signals[i]
  const order = review.orders[key]![i]
  const direction = plan.side === 'buy' ? '买入' : '卖出'
  const stamp = (sec: number) => new Date((9 * 3600 + 30 * 60 + sec) * 1000).toISOString().slice(11, 19)
  const route = { phone: '手机', email: '邮件', both: '两路同时', team: '原队' }
  const lines = [
    direction +
      '计划 · ' +
      (order.ordered === null
        ? '未委托'
        : '模拟委托 ' +
          order.ordered +
          ' 股，成交 ' +
          order.filled +
          ' 股，撤销 ' +
          order.cancelled +
          ' 股') +
      '。',
  ]
  if (review.orders.B?.[i].ordered == null) return lines
  const proof = (name: 'phone' | 'email') => {
    const data = plan[name]
    if (data.known === null || data.known >= plan.stop) return route[name] + '未证实'
    if (data.delivered === null) return route[name] + '失败'
    return route[name] + stamp(data.delivered) + ' 送达、' + stamp(data.known) + ' 获证'
  }
  lines.push(proof('phone') + '。' + proof('email') + '。')
  const start =
    order.via !== null && order.start !== null
      ? route[order.via] + '起算 ' + stamp(order.start)
      : '未取得起算时间'
  lines.push(start + '，计划截止 ' + stamp(plan.stop) + '。')
  return lines
}

const columns = [
  '账户',
  '扣费损益',
  '交易费',
  '最大回撤',
  '持仓峰值',
  '成交 / 计划',
  '相对基准',
  '净增量',
]
type Result = ReturnType<typeof report>[number]
function coverage(data: Summary | undefined) {
  return data?.plans == null || data.covered === null ? '—' : data.covered + ' / ' + data.plans
}

function channels(messages: Message | undefined) {
  const group = box('receipts')
  group.append(title('原队委托生效后，何时能确认送达？'))
  if (!messages) {
    group.append(paragraph('个人表没有逐条消息凭证。送达耗时、投递失败和未证实次数均留空。'))
    return group
  }
  const cards = box('duo')
  const secs = (n: Value) => (n === null ? '—' : n + ' 秒')
  for (const via of ['phone', 'email'] as const) {
    const e = messages[via]
    const text = via === 'phone' ? '手机' : '邮件'
    const head = box(
      'head',
      el('b', '', text),
      el('span', 'sub', '确认 ' + e.confirmed + ' / ' + (e.confirmed + e.failed + e.unknown)),
    )
    cards.append(
      box(
        'note',
        head,
        box(
          'mini',
          field('送达中位', secs(e.delivered)),
          field('送达 P95', secs(e.p95)),
          field('获证中位', secs(e.known)),
        ),
        paragraph('明确失败 ' + e.failed + ' 份，截止前未证实 ' + e.unknown + ' 份。'),
      ),
    )
  }
  group.append(
    cards,
    paragraph(
      '两路分别统计，只看有原委托的计划。耗时从委托生效算起，仅对截止前已有送达凭证的记录取值。受理不能证明送达，送达也不能证明已读。',
    ),
  )
  return group
}

function reason(
  row: Result,
  base: Summary | undefined,
  days: string[],
  sameBasis: boolean,
  ready: boolean,
) {
  const data = row.data
  if (!data) return '没有本人记录，个人净增量留空。'
  if (data.complete !== days.length) {
    const checked = new Set(
      row
        .record!.rows.filter(r => r.equity !== null && r.holding !== null && r.fees !== null)
        .map(r => r.date),
    )
    return (
      '完整日结 ' +
      data.complete +
      ' / ' +
      days.length +
      '，请先核对 ' +
      days
        .filter(d => !checked.has(d))
        .slice(0, 3)
        .join('、') +
      ' 的净资产、持仓市值和交易费。'
    )
  }
  if (data.breach) {
    const point = row.record!.rows.find(r => r.date === data.breach)!
    return (
      data.breach +
      ' 首次超过 35% 的收盘持仓上限。当日持仓占比 ' +
      positionLabel(point.holding!, point.equity!) +
      '。保留盈亏和回撤，暂停计算相对差额与净增量。'
    )
  }
  if (row.book === 'BASE') return '这条路径用作比较起点。各账户的费用已在自己的收盘净资产中扣除。'
  if (!base || base.pnl === null) return '缺少完整基准。请核对 BASE 的期初与全季日结。'
  if (base.breach) return '基准超过持仓上限，暂停计算所有相对差额。'
  if (data.capital !== base.capital) return '期初本金与基准不一致，暂停计算相对差额。'
  if (!sameBasis) return '确认事先登记、相同风险预算和扣费口径后，才能比较。'
  if (!ready) return '可比较扣费后损益。补齐四项新增开销并确认无重复扣费，才能计算净增量。'
  return ''
}

function rowTable(rows: Result[], focus: Book, choose: (book: Book) => void) {
  const board = box('board')
  const list = box('table')
  const headings = box('columns', ...columns.map(x => el('span', '', x)))
  headings.setAttribute('aria-hidden', 'true')
  list.append(headings)
  for (const row of rows) {
    const data = row.data
    const control = button('', () => choose(row.book), 'line')
    control.dataset.book = row.book
    control.setAttribute('aria-pressed', String(focus === row.book))
    control.disabled = !data
    const label = box('rowtitle', el('b', '', names[row.book]))
    const badge = !data ? '待核' : data.breach ? '超出 35%' : data.pnl === null ? '缺日结' : null
    if (badge) label.append(el('small', 'badge', badge))
    const values = [
      yen(data?.pnl ?? null, true),
      yen(data?.fees ?? null),
      pct(data?.drawdown ?? null),
      peakLabel(data),
      coverage(data),
      yen(row.gap, true),
      yen(row.increment, true),
    ]
    control.append(label, ...values.map((value, i) => field(columns[i + 1], value)))
    list.append(control)
  }
  board.append(
    title('同一季度，各自结算'),
    paragraph('金额为元。点一行查看当天账目。部分成交也算有成交，未送达和未成交的计划留在分母内。'),
    list,
    paragraph(
      '每行代表一种独立情况，不能把各行净增量相加。D 队只做复现和证伪。相同预算约束下仍可能承担不同风险。',
    ),
  )
  return board
}

export function renderResults(
  root: HTMLElement,
  review: Review,
  costs: Costs,
  basis: boolean,
  paid: boolean,
  initial: Book,
) {
  const days = calendar(review.period)
  const additional = paid ? outlay(costs) : null
  const all = report(review, paid ? costs : { ...costs, notice: null }, basis)
  const base = all.find(r => r.book === 'BASE')
  const entries = all.filter(r => r.data || r.book === 'ME' || r.book === 'BASE')
  const available = entries.filter(x => x.data).map(x => x.book)
  const first = available.includes(initial) ? initial : available[0]
  let dispose = () => {}
  const view = box('focus')
  const slot = box('top')
  const schedule = box('controls')
  const chooser = choice(
    '复盘账户',
    available,
    first,
    k => names[k],
    v => select(v, false),
  )
  const picker = chooser.querySelector('select')!
  const amount = box(
    'costs',
    field('新增数据', yen(costs.data)),
    field('新增模型', yen(costs.model)),
    field('新增通知', yen(costs.notice)),
    field('新增设施', yen(costs.infra)),
    field('已有订阅 · 不扣', yen(costs.existing)),
    field('本季新增合计', yen(additional)),
  )
  const table = rowTable(entries, first, k => select(k, true))
  function select(book: Book, returnTop: boolean) {
    const row = all.find(x => x.book === book)!
    const data = row.data!
    const record = row.record!
    dispose()
    const why = reason(row, base?.data, days, basis, additional !== null)
    const chart = timeline(
      days,
      record,
      row.gap !== null ? base?.record : undefined,
      data.breach ?? data.low,
      day => orderNotes(review, book, day),
    )
    dispose = chart.clear
    const ready = el('div', 'metrics')
    ready.append(
      field('扣费损益', yen(data.pnl, true)),
      field('最大回撤', pct(data.drawdown)),
      field('成交 / 计划', coverage(data)),
      field('持仓峰值', peakLabel(data)),
    )
    const summary = box(
      'outcome',
      box('head', title(names[book]), el('span', 'sub', '本金 ' + yen(data.capital) + ' 元')),
      ready,
    )
    if (why) summary.append(paragraph(why, data.breach || data.pnl === null ? 'warning' : 'hint'))
    else
      summary.append(
        box(
          'net',
          el('span', '', book === 'ME' ? '本人净增量' : '模拟净增量'),
          el('b', '', yen(row.increment, true) + ' 元'),
        ),
        paragraph('相对基准 ' + yen(row.gap, true) + ' 元，再扣 ' + yen(additional) + ' 元。'),
      )
    if (data.high && data.low)
      summary.append(
        paragraph('最大回撤从 ' + dayText(data.high) + ' 到 ' + dayText(data.low) + '，按收盘计。'),
      )
    const planInfo = el('div', 'reasons')
    if (review.orders?.[book]) {
      const orders = review.orders[book]!
      for (const why of outcomes) {
        const count = orders.filter(x => x.status === why).length
        if (count) planInfo.append(el('span', 'reason', status[why] + ' ' + count))
      }
    }
    view.replaceChildren(box('pairing', summary, chart.root), planInfo)
    for (const b of table.querySelectorAll('button'))
      b.setAttribute('aria-pressed', String(b.dataset.book === book))
    picker.value = book
    if (returnTop) {
      picker.focus({ preventScroll: true })
      slot.scrollIntoView({ block: 'start' })
    }
  }
  schedule.append(
    chooser,
    el('span', 'sub', days[0] + ' 至 ' + days.at(-1) + ' · ' + days.length + ' 个开市日'),
  )
  slot.append(schedule, view)
  root.replaceChildren(
    slot,
    table,
    channels(review.messages),
    title('项目实际新增开销 · 元'),
    amount,
    paragraph(
      '本人或模拟净增量 = 本账户扣费损益 − 基准扣费损益 − 本季新增合计。已有订阅不扣。差额不能直接归因为 AI。',
    ),
    details(
      '比较规则与限制',
      paragraph(
        '从期初本金开始，最大回撤取每个收盘日相对历史最高净资产的最大降幅。持仓峰值取收盘持仓市值占收盘净资产的最高比例。是否超过 35% 在四舍五入前判断。',
      ),
      paragraph(
        review.mode
          ? '本页用同一条虚构价格路径。基准期初买入、末日卖出，A、B、C、D 分别以 20、4、6、4 个开市日为周期。每次买入最多用期初本金的 15%，卖出时尝试卖出全部可卖股数。'
          : '个人文件仅含日结合计。比较条件由本人声明，页面不能验证登记时点、交易或基准来源。未提交某一路径时不从模拟样例补数。',
      ),
      paragraph(
        '没有外部入金、出金或杠杆。收盘净资产已扣除交易费，项目开销仅在最后另扣一次。每条延迟路径都从同样的本金独立开始，未按时间先后模拟的合计数无法验证逐笔时序。',
      ),
    ),
  )
  select(first, false)
  return () => {
    dispose()
    root.replaceChildren()
  }
}
