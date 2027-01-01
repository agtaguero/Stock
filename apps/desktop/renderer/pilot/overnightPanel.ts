import { capitals, modes, waits } from './cohortLedger'
import { box, button, choice, details, el, field, paragraph, yen } from './quarterElements'
import {
  connections,
  gap,
  grants,
  overnight,
  rollReceipt,
  routes,
  timeAt,
  type Link,
  type Renewal,
  type Route,
  type RollSelection,
  type Leg,
  type Revision,
  type DayPair,
} from './overnight'
import { type PoolConfig } from './sharedBook'

const names = { phone: '手机', email: '邮件', both: '两路取早', source: '团队即时', none: '不续许可' }
const links: Record<Link, string> = {
  open: '开场在线',
  just: '第 19 秒重连',
  exact: '第 20 秒重连',
  changed: '第 21 秒重连',
  batch: '第 51 秒 · 合并',
  cancel: '第 90 秒 · 撤单',
  confirmed: '第 135 秒 · 确认',
  close: '15:00 收盘',
  holiday: '元旦上午',
  next: '节后开场',
  stale: '节后第 81 秒',
  down: '持续离线',
  no_phone: '手机无凭证',
  late: '凭证迟至截止',
}
const updates: Record<Revision['state'], string> = {
  order: '委托已生效',
  batch: '部分成交',
  cancelling: '正在撤单',
  cancelled: '余量已撤',
  filled: '全部成交',
  finished: '撤单前已成',
}
const changes: Record<Revision['change'], string> = {
  unchanged: '持仓未变',
  open: '建仓',
  close: '清仓',
  increase: '加仓',
  decrease: '减仓',
}
const result: Record<string, string> = {
  no_notice: '未交接首版',
  unknown: '未证实送达',
  expired: '赶上截止或更晚',
  insufficient_sellable: '可卖股数不足',
  insufficient_cash: '现金不足',
  unfilled: '未成交',
  partial: '部分成交',
  complete: '全部成交',
}
const records: Record<string, string> = {
  reserved: '委托生效',
  filled: '成交',
  expired: '截止同秒不计',
  released: '结单释放',
  duplicate: '重复不计',
  not_after_activation: '早于或同于生效',
  complete: '无剩余量',
}
const qty = (amount: number) => amount.toLocaleString('zh-CN') + ' 股'
const stamp = (seconds: number) => {
  const hms = seconds >= gap ? seconds - gap + 34200 : seconds + 53640
  return new Date(hms * 1000).toISOString().slice(11, 19)
}
const when = (at: number | null) => (at === null ? '未证实' : stamp(at))
const fmt = (fen: number) => yen(fen) + ' 元'
const title = (text: string) => el('h4', 'rl-title', text)
const slot = (m: Revision) => stamp(m.start) + ' – ' + stamp(m.until) + ' 前'

function messageCause(m: Revision, selection: RollSelection, c: Route) {
  const t = timeAt(selection.link)
  if (t === null) return '持续离线'
  if (t >= m.until) return '已错过本版'
  if (m.start >= gap && ![c, 'both'].includes(selection.renewed)) return '本路未续许可'
  return '未交接'
}

function timeline(m: Revision, selection: RollSelection) {
  const col = box('rl-proof')
  for (const c of routes) {
    const p = rollReceipt(m, c, selection)
    const entry = box('rl-letter', el('strong', '', names[c]))
    if (!p) entry.append(el('span', 'rl-skip', messageCause(m, selection, c)))
    else
      entry.append(
        field('交接', stamp(p.sent)),
        field('送达', when(p.delivered)),
        field('获证', when(p.known)),
      )
    col.append(entry)
  }
  let why =
    m.state === 'order'
      ? '只有首版委托能启动等待。部分成交一旦可见，就停发本版。'
      : m.state === 'batch'
        ? '首笔部分成交后合并 30 秒。汇总只更新进展，不重新计时。'
        : m.state === 'cancelling'
          ? '撤单请求打断合并等待。确认前仍可能有成交，原冻结继续有效。'
          : '结单保留所有已发生的模拟成交，不能据此再发起申请。'
  if (m.key === 'E1.4' && m.state === 'finished')
    why = '确认撤单之前，原队已经全部成交。没有剩余股数可撤。'
  col.append(paragraph(why))
  return col
}

function revision(m: Revision, source: DayPair, selection: RollSelection) {
  const p = m.start < gap ? source.first : source.second
  const show = box(
    'rl-private',
    title('原队持仓 · ' + changes[m.change]),
    box(
      'rl-grid',
      field('本单已成', qty(m.shares)),
      field('累计均价', m.average4 === null ? '—' : (m.average4 / 10000).toFixed(4) + ' 元'),
      field('委托剩余', qty(m.remaining)),
      field('实际持有', qty(m.position)),
    ),
  )
  const fills = p.ticks.slice(0, m.used)
  if (fills.length) {
    const lines = box('rl-lines')
    for (const [t, n, price, fee] of fills)
      lines.append(
        box(
          'rl-fill',
          el('time', '', stamp(t + (m.start < gap ? 0 : gap))),
          el('span', '', qty(n) + ' × ' + yen(price) + ' 元'),
          el('span', '', '费用 ' + fmt(fee)),
        ),
      )
    show.append(lines)
  } else show.append(paragraph('本版还没有成交。'))
  if (m.released) show.append(paragraph('确认时撤销余量 ' + qty(m.released) + '。'))
  const explanation = box('rl-channel', title('可交接时段 · ' + slot(m)), timeline(m, selection))
  return box('rl-details', explanation, show)
}

function activation(p: Leg, buy: boolean, config: PoolConfig) {
  const { at, via } = p.decision
  if (at === null || !via)
    return p.result === 'unknown' ? '只有交接记录，没有可用的送达凭证。' : '未收到可用于等待的委托首版。'
  const tag = stamp(at + (buy ? 0 : gap))
  if (!config.wait) return tag + ' · 原队即时生效，独立于两路提醒。'
  const base = names[via] + ' · ' + tag + ' 等待结束'
  const difference = (buy ? 90 : 361) - at
  return (
    base +
    (difference === 0
      ? '，与截止同秒。'
      : difference > 0
        ? '，还剩 ' + difference + ' 秒。'
        : '，已晚 ' + -difference + ' 秒。')
  )
}

function bars(label: string, n: number, max: number) {
  const blocks = box('rl-blocks')
  blocks.setAttribute('aria-hidden', 'true')
  for (let i = 0; i < max; i += 100) blocks.append(el('i', i < n ? 'rl-lit' : ''))
  return box('rl-bar', el('span', '', label), blocks, el('b', '', qty(n)))
}

function dayCard(p: Leg, team: Leg, buy: boolean, config: PoolConfig) {
  const header = box(
    'rl-kicker',
    el('b', '', buy ? '12 月 31 日　买入' : '1 月 4 日　卖出'),
    el('span', '', buy ? '14:55:30 前' : '09:36:01 前'),
  )
  const head = box(
    'rl-head',
    el('strong', 'rl-quantity', qty(p.filled)),
    el('span', 'rl-tag', result[p.result]),
  )
  const explanation = paragraph(activation(p, buy, config), 'rl-reason')
  const display = box(
    'rl-day',
    header,
    head,
    explanation,
    bars(config.wait ? '观察' : '即时', p.filled, team.filled),
    bars('原队', team.filled, team.filled),
  )
  let text = ''
  if (buy) {
    text = p.pending ? '其中 ' + qty(p.pending) + ' 在撤单确认前成交。' : '撤单确认前没有新增成交。'
    if (p.result === 'expired') text = '申请已截止，不冻结资金。'
    else if (p.result === 'no_notice' || p.result === 'unknown') text = '后续进展不会重新启动等待。'
    text += '当日可卖 0 股。'
  } else {
    if (p.result === 'insufficient_sellable') text = '本次须有 200 股可卖。不能改成少卖一手。'
    else if (p.result === 'partial') text = '首笔早于生效时间，只能成交第二笔。'
    else if (p.result === 'no_notice') text = '首日的关窗许可已失效，不自动续订。'
    else if (p.result === 'unknown') text = '没有可用凭证，不生成模拟委托。'
    else text = '本次结束后还持有 ' + qty(p.position) + '。'
  }
  display.append(paragraph(text, 'rl-note'))
  return display
}

function log(p: Leg, buy: boolean) {
  const parent = box('rl-log', title(buy ? '12 月 31 日 · 模拟买入' : '1 月 4 日 · 模拟卖出'))
  if (!p.ledger.length) {
    parent.append(paragraph(result[p.result] + '。没有冻结，也没有新增费用。'))
    return parent
  }
  const base = buy ? 0 : gap
  let count = 0
  for (const [at, kind, cash, frozen, free, locked, left] of p.ledger) {
    const t = kind === 'filled' ? p.ticks[count++] : null
    const label = records[kind] ?? '无变化'
    const detail = t ? qty(t[1]) + ' × ' + fmt(t[2]) + '，费用 ' + fmt(t[3]) : ''
    const effect = buy
      ? '可用 ' + fmt(cash - frozen) + ' · 冻结 ' + fmt(frozen)
      : '可卖 ' + qty(free) + ' · 冻结 ' + qty(locked)
    const row = box(
      'rl-entry',
      el(
        'b',
        '',
        stamp(at + base) + '　' + label + (kind === 'filled' && buy && at >= 90 ? ' · 撤单中' : ''),
      ),
      el('span', '', detail),
      el('small', '', effect + ' · 剩余 ' + qty(left)),
    )
    parent.append(row)
  }
  return parent
}
function explain(path: DayPair, source: DayPair) {
  const before = path.opening
  return [
    box(
      'rl-grid',
      field('戊的账面变化', fmt(path.contribution)),
      field('原队同项', fmt(source.contribution)),
      field('两笔费用', fmt(path.paid)),
      field('期末现金', fmt(path.second.cash)),
    ),
    paragraph(
      '戊的账面变化只算两天的现金净额和剩余股数按每股 10 元计的价值，已扣本例费用。未计甲至丁的估值变化。',
    ),
    paragraph(
      '承接四股账户的现金 ' +
        fmt(before.cash) +
        ' 和已付费用 ' +
        fmt(before.past_fees) +
        '，不补钱。甲、乙、丙、丁、戊下一开市日分别可卖 ' +
        path.overnight.map(qty).join('、') +
        '。',
    ),
    box('rl-logs', log(path.first, true), log(path.second, false)),
    paragraph('逐笔列审核时点。早于生效的记录在生效时排除。撤单确认与到期先于同秒可见的成交。'),
  ]
}
export function mountOvernight(root: HTMLElement) {
  const config: PoolConfig = { capital: 200000, wait: 1, first: 'A1', channel: 'both' }
  const selection: RollSelection = { link: 'just', renewed: 'both' }
  let view = overnight(config)
  let selected = 0
  const section = box('roll')
  const sub = box('rl-story')
  const totals = box('rl-totals')
  const live = el('span', 'rl-live')
  live.role = 'status'
  live.setAttribute('aria-atomic', 'true')
  const scenario = box('rl-scenarios')
  const controls = box('rl-controls')
  const focus = box('rl-focus')
  const tabs = box('rl-tabs')
  const foot = details('核对观察账户与每一笔冻结', totals)
  const select = choice(
    '首次连接',
    connections,
    selection.link,
    k => links[k],
    k => {
      selection.link = k
      refresh()
    },
  )
  const filter = choice(
    '观察渠道',
    modes,
    config.channel,
    v => names[v],
    v => {
      config.channel = v
      refresh()
    },
  )
  const delay = choice(
    '等待时间',
    waits,
    config.wait,
    v => (v ? v + ' 分钟' : '原队即时'),
    v => {
      config.wait = v
      if (!v) config.channel = 'both'
      refresh()
    },
  )
  const renewal = choice(
    '节后许可',
    grants,
    selection.renewed,
    v => (v === 'both' ? '两路都续' : v === 'none' ? names.none : '只续' + names[v]),
    v => {
      selection.renewed = v
      refresh()
    },
  )
  controls.append(select, filter, delay, renewal)
  const principal = choice(
    '期初本金',
    capitals,
    config.capital,
    v => v / 10000 + ' 万元',
    v => {
      config.capital = v
      refresh()
    },
  )
  const tie = choice(
    '同秒申请',
    ['A1', 'B1'] as const,
    config.first,
    v => (v === 'A1' ? '甲先申请' : '乙先申请'),
    v => {
      config.first = v
      refresh()
    },
  )
  const more = details(
    '本金与前序账户',
    box('rl-params', principal, tie),
    paragraph(
      '甲至丁先共用一个账户，旧委托全部释放后再买入戊。戊按本金的 5% 计算，含费用、按整手。切换顺序只影响前序现金与持仓。',
    ),
  )
  const picked = ['open', 'just', 'exact', 'changed'] as const
  const presets = picked.map((link, i) =>
    button(
      ['开场在线', '第 19 秒', '第 20 秒', '第 21 秒'][i],
      () => {
        selection.link = link
        refresh()
      },
      'rl-preset',
    ),
  )
  const reset = button(
    '重置',
    () => {
      Object.assign(config, { capital: 200000, wait: 1, first: 'A1', channel: 'both' })
      Object.assign(selection, { link: 'just', renewed: 'both' })
      selected = 0
      foot.open = more.open = false
      refresh()
    },
    'rl-clear',
  )
  scenario.append(...presets, reset)
  const caveat = paragraph('每格 100 股。只比较戊，合成事件不计入业绩。', 'rl-scale')
  const nav = box('rl-nav', title('原队提醒时间线'), el('span', '', '两路模拟回执 · 仅本机'))
  const versions = view.messages.map((m, i) => {
    const item = button(
      '',
      () => {
        selected = i
        highlight()
      },
      'rl-tab',
    )
    tabs.append(item)
    return item
  })
  function highlight() {
    const current = view.messages[selected]
    for (const [i, item] of versions.entries()) item.setAttribute('aria-pressed', String(selected === i))
    focus.replaceChildren(revision(current, view.source, selection))
  }
  function refresh() {
    view = overnight(config)
    const path = view.path(selection)
    const { first, second } = path
    const values = [
      selection.link,
      config.channel,
      config.wait,
      selection.renewed,
      config.capital,
      config.first,
    ]
    ;[select, filter, delay, renewal, principal, tie].forEach((field, i) => {
      field.querySelector('select')!.value = String(values[i])
    })
    filter.querySelector('select')!.disabled = !config.wait
    presets.forEach((p, i) => p.setAttribute('aria-pressed', String(selection.link === picked[i])))
    for (const [i, message] of view.messages.entries()) {
      versions[i].replaceChildren(
        el('small', '', (i < 4 ? '买 ' : '卖 ') + message.key),
        el('b', '', updates[message.state]),
      )
    }
    const held = qty(path.overnight[4])
    const carried = box(
      'rl-bridge',
      el('span', '', '休市 3 天'),
      el('strong', '', held),
      el('span', '', '节后可卖'),
    )
    sub.replaceChildren(
      dayCard(first, view.source.first, true, config),
      carried,
      dayCard(second, view.source.second, false, config),
    )
    const label = config.wait
      ? names[config.channel] + ' · ' + config.wait + ' 分钟'
      : '即时原队，提醒不影响成交'
    caveat.textContent =
      label +
      '　·　每格 100 股　·　' +
      config.capital / 10000 +
      ' 万元，' +
      (config.first === 'A1' ? '甲' : '乙') +
      '先'
    live.textContent =
      links[selection.link] +
      '，买入 ' +
      qty(first.filled) +
      '，节后卖出 ' +
      qty(second.filled) +
      '，' +
      result[second.result]
    totals.replaceChildren(...explain(path, view.source))
    highlight()
  }
  const criteria = details(
    '如何判断是否还来得及？',
    paragraph(
      '只看委托首版。分别计算每路送达加等待、实际获证两个时点，取较晚者。两路都可用时取较早一路。手机交接后 10 秒送达、18 秒获证，邮件为 40 秒和 46 秒。异常情形单独列出。',
    ),
    paragraph(
      '12 月 31 日 14:54:00 原队申请买入。第 90 秒请求撤单，第 135 秒确认。1 月 1 日至 3 日休市，4 日 09:30:00 申请卖出。必须足额可卖 200 股。原队完成后不再接受新申请，已生效委托可继续到期。',
    ),
    paragraph(
      '演练期间保持原订阅，关窗许可一天内有效。节后要单独续选，连接恢复也不补过期版本。上方观察渠道只用于选取凭证，不会改变原队成交或预设交接。切换「原队即时」只对照原队，提醒时间线仍可查看。',
    ),
    paragraph(
      '简讯只标明模拟事件与有效时段。股数、价格和费用为本机虚构明细。两天共用同一本金，不连接真实账户或收件人。',
    ),
  )
  section.append(scenario, controls, live, sub, caveat, more, foot, nav, tabs, focus, criteria)
  root.replaceChildren(section)
  refresh()
  return () => root.replaceChildren()
}
