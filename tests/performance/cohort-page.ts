import {
  CohortIssue,
  decodePair,
  loadCohort,
  type Entry,
  type Proof,
} from '../../apps/desktop/renderer/pilot/cohortInput'
import {
  capitals,
  compare,
  modes,
  outcomes,
  waits,
  type Ledger,
  type Mode,
  type Outcome,
  type Principal,
  type Reason,
  type Selection,
  type Trace,
} from '../../apps/desktop/renderer/pilot/cohortLedger'
import dates from './fixtures/cohort-sessions.txt?raw'
import planCsv from '../../docs/evidence/p2/cohort-plans.csv?raw'
import tickCsv from '../../docs/evidence/p2/cohort-prints.csv?raw'

const sessions = new Set(dates.trim().split('\n'))
const names: Record<Outcome, string> = {
  failed: '投递失败',
  unconfirmed: '送达未证实',
  expired: '等待后失效',
  no_position: '无可卖持仓',
  no_cash: '资金不足',
  unfilled: '委托未成交',
  partial: '部分成交',
  complete: '全部成交',
  no_source_order: '原队未委托',
}
const explanation: Record<Outcome, string> = {
  failed: '所选渠道在截止前均已确认投递失败。这一档不模拟委托。',
  unconfirmed: '截止前未能证实送达，按不操作保留账户。无法断定是否真的收到。',
  expired: '等到可操作时计划已结束。保留这次错过，不模拟委托。',
  no_position: '本档此前没有留下可卖股份，未生成模拟卖单。',
  no_cash: '该档可用预算不足以按限价买一手并支付费用。',
  unfilled: '已有有效模拟委托，在截止前没有满足条件的成交。全部撤销。',
  partial: '只完成了部分模拟委托，余量已在截止时撤销。',
  complete: '本档模拟委托在截止前完成。',
  no_source_order: '原队未能发出委托，跳过延迟演练。',
}
const skip: Record<Reason, string> = {
  complete: '已完成，后续不用',
  not_after_activation: '事件未晚于起算',
  expired: '到截止时仍不可用',
  insufficient_evidence: '非逐笔增量',
  stale: '超过 5 秒',
  unknown: '状态未知',
  halted: '停牌',
  locked_up: '涨停封单',
  locked_down: '跌停封单',
  outside_band: '超过价格带',
  outside_limit: '含滑点超限价',
  no_lot: '参与量不足整手',
  filled: '模拟成交',
}
const paths = { team: '原队', phone: '手机', email: '邮件', both: '两路同时可用' }
const filters = { both: '两路最早可用', phone: '仅手机', email: '仅邮件' }
const reasons = { expiry: '到期', cancel: '撤单', revision: '更正' }
const actions = { all: '全部', buy: '买入', sell: '卖出' }
const interval = (i: number) => (i === 0 ? '原队' : waits[i] + ' 分钟')
const fmt = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const amount = (n: number | null) => (n === null ? '—' : fmt.format(n / 100))
const signed = (n: number) => (n > 0 ? '+' : '') + amount(n)
const clock = (s: number | null) => {
  if (s === null) return '—'
  const t = 34200 + s
  return [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60]
    .map(n => String(n).padStart(2, '0'))
    .join(':')
}
const pct = (count: number, total: number) =>
  total ? Number(((count * 100) / total).toFixed(1)) + '%' : '—'
const total = (a: number[]) => a.reduce((n, x) => n + x, 0)
const take = (a: number[], s: Outcome) => a[outcomes.indexOf(s)]
const filled = (a: number[]) => take(a, 'complete') + take(a, 'partial')
const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id)! as T
function node<K extends keyof HTMLElementTagNameMap>(root: Element, tag: K, text = '', cls = '') {
  const el = document.createElement(tag)
  if (text) el.textContent = text
  if (cls) el.className = cls
  root.append(el)
  return el
}
function show(id: string, value: string) {
  get(id).textContent = value
}
function press(el: HTMLElement, on: boolean) {
  el.setAttribute('aria-pressed', String(on))
}
function button(parent: Element, label: string, handler: () => void, cls = '') {
  const el = node(parent, 'button', label, cls)
  el.type = 'button'
  el.addEventListener('click', handler)
  return el
}
const principal = get<HTMLSelectElement>('capital')
const planSelect = get<HTMLSelectElement>('plan')
const prev = get<HTMLButtonElement>('prev')
const next = get<HTMLButtonElement>('next')
const picker = get<HTMLInputElement>('files')
const filesPanel = get<HTMLDetailsElement>('import')
const detail = get<HTMLDetailsElement>('detail')
let plans: Entry[] = []
let books: Ledger[] = []
let index = 1
let mode: Mode = 'both'
let side: Selection = 'all'
let status: Outcome | null = null
let current = 0
let visible: number[] = []
let generation = 0

function bars(el: Element, counts: number[]) {
  const ns = document.querySelector('svg')!.namespaceURI
  const plot = document.createElementNS(ns, 'svg')
  const full = take(counts, 'complete'),
    partial = take(counts, 'partial'),
    empty = take(counts, 'unfilled')
  const size = total(counts)
  plot.setAttribute('viewBox', '0 0 ' + (size || 1) + ' 1')
  plot.setAttribute('preserveAspectRatio', 'none')
  plot.setAttribute('aria-hidden', 'true')
  let cursor = 0
  for (const [i, n] of [full, partial, empty, size - full - partial - empty].entries()) {
    if (!n) continue
    const bar = document.createElementNS(ns, 'rect')
    bar.setAttribute('x', String(cursor))
    bar.setAttribute('width', String(n))
    bar.setAttribute('height', '1')
    bar.setAttribute('fill', 'var(--' + ['deep', 'mid', 'blank', 'gap'][i] + ')')
    plot.append(bar)
    cursor += n
  }
  el.append(plot)
}
function renderScore() {
  const counts = books[index].counts[side],
    n = total(counts),
    hit = filled(counts)
  show('selected', index ? filters[mode] + ' · ' + interval(index) : '原队 · 不等通知')
  show('score', n ? hit + ' / ' + n : '—')
  show('lead', n ? '笔 · 成交覆盖率 ' + pct(hit, n) : '该方向没有计划')
  show('total', actions[side] + ' · ' + n + ' 笔')
  const issued = hit + take(counts, 'unfilled')
  show(
    'gate',
    issued
      ? '实际生成 ' +
          issued +
          ' 笔模拟委托，其中 ' +
          take(counts, 'unfilled') +
          ' 笔未成交（' +
          pct(take(counts, 'unfilled'), issued) +
          '）。以下比例用全部 ' +
          n +
          ' 份计划计算。'
      : '本档未生成模拟委托。未成交占委托的比例不适用。',
  )
  for (const [i, el] of Array.from(get('ranges').children).entries()) {
    const count = books[i].counts[side],
      v = filled(count)
    el.replaceChildren()
    press(el as HTMLElement, i === index)
    node(el, 'span', interval(i))
    bars(el, count)
    node(el, 'strong', n ? v + ' / ' + n : '—')
    node(el, 'span', pct(v, n))
    const summary = ['complete', 'partial', 'unfilled']
      .map(k => names[k as Outcome] + take(count, k as Outcome))
      .join('，')
    const title =
      interval(i) +
      '，' +
      summary +
      '，未委托' +
      (n - v - take(count, 'unfilled')) +
      '，覆盖率 ' +
      pct(v, n)
    el.setAttribute('aria-label', title)
    el.setAttribute('title', title)
  }
  const team = filled(books[0].counts[side])
  show(
    'difference',
    n
      ? (index
          ? '与原队相比，有成交的计划' +
            (team === hit ? '数相同' : (hit > team ? '多 ' : '少 ') + Math.abs(team - hit) + ' 笔') +
            '。'
          : '原队从生效时刻算起。') + '各档复用同一批计划，不能相加。'
      : '换个方向查看，账户仍按全部买卖计算。',
  )
  for (const [i, el] of Array.from(get('reasons').children).entries()) {
    const k = outcomes[i],
      v = counts[i]
    el.replaceChildren()
    press(el as HTMLElement, status === k)
    el.setAttribute('aria-label', names[k] + ' ' + v + ' 笔，占全部 ' + pct(v, n))
    node(el, 'span', names[k])
    node(el, 'strong', String(v), k === 'partial' || k === 'complete' ? 'em' : '')
    node(el, 'small', pct(v, n))
  }
}
function receipt(proof: Proof, stop: number) {
  if (proof.known === null) return '没有送达证明'
  const info = proof.delivered === null ? '失败' : '送达 ' + clock(proof.delivered)
  return info + ' · 得知 ' + clock(proof.known) + (proof.known >= stop ? '（已截止）' : '')
}
function hitText(row: Trace) {
  return row.filled === null ? '未委托' : row.filled + ' / ' + row.ordered + ' 股'
}
function showCase() {
  const pos = visible.indexOf(current)
  const count = visible.length
  prev.disabled = pos <= 0
  next.disabled = pos === -1 || pos >= count - 1
  get('nav').hidden = !count
  get('case').hidden = !count
  show(
    'path',
    [
      interval(index),
      actions[side],
      status ? names[status] : '全部结果',
      count ? '第 ' + (pos + 1) + ' / ' + count + ' 笔' : '暂无相符计划',
    ].join(' · '),
  )
  const clear = ['clocks', 'ledger', 'observations']
  for (const id of clear) get(id).replaceChildren()
  if (!count) {
    show('finding', '')
    return
  }
  planSelect.value = String(current)
  const p = plans[current],
    row = books[index].rows[current]
  show(
    'finding',
    names[row.status] +
      '。' +
      explanation[row.status] +
      (index ? ' 同一计划原队为' + hitText(books[0].rows[current]) + '。' : ''),
  )
  const terms = [
    ['手机', receipt(p.phone, p.stop)],
    ['邮件', receipt(p.email, p.stop)],
    ['本档起算', row.via ? paths[row.via] + ' · ' + clock(row.start) : '未起算'],
    [reasons[p.end], clock(p.stop) + ' · 限价 ' + amount(p.limit) + ' 元'],
  ]
  for (const [label, value] of terms) {
    const line = node(get('clocks'), 'div', '', 'line')
    node(line, 'span', label, 'compact')
    node(line, 'strong', value)
  }
  for (const [label, value] of [
    ['模拟委托 / 股', row.ordered],
    ['成交 / 股', row.filled],
    ['撤销 / 股', row.cancelled],
    ['日末持有 / 股', row.held],
    ['当日余可卖 / 股', row.sellable],
    ['交易费 / 元', amount(row.fees)],
    ['成交额 / 元', amount(row.notional)],
    ['现金 / 元', amount(row.cash)],
    ['日末估值 / 元', amount(row.value)],
  ] as const) {
    const pair = node(get('ledger'), 'div')
    node(pair, 'dt', label)
    node(pair, 'dd', String(value ?? '—'))
  }
  if (!row.steps.length) {
    node(
      get('observations'),
      'p',
      row.ordered === null ? '本档未委托，不模拟成交。' : '随附记录没有逐笔观察，未模拟成交。',
      'hint',
    )
  }
  for (const [k, [reason, qty, price, fee]] of row.steps.entries()) {
    const item = p.tape[k]
    const line = node(get('observations'), 'div', '', 'tick')
    for (const [label, value] of [
      ['事件', clock(item.event)],
      ['可用', clock(item.available)],
      ['原价 / 元', amount(item.price)],
      ['增量 / 股', String(item.volume)],
    ]) {
      const cell = node(line, 'div')
      node(cell, 'small', label)
      node(cell, 'span', value)
    }
    node(
      line,
      'b',
      qty ? qty + ' 股 × ' + amount(price) + ' 元，新增费用 ' + amount(fee) + ' 元' : skip[reason],
      qty ? 'em' : '',
    )
  }
}
function inspect() {
  visible = []
  planSelect.replaceChildren()
  for (const [i, p] of plans.entries()) {
    if ((side !== 'all' && p.side !== side) || (status && books[index].rows[i].status !== status))
      continue
    visible.push(i)
    const entry = node(
      planSelect,
      'option',
      p.day + ' · ' + actions[p.side] + ' · ' + p.id + ' / ' + p.revision,
    )
    entry.value = String(i)
  }
  if (!visible.includes(current)) current = visible[0] ?? -1
  showCase()
}

function balances() {
  const table = get('table')
  table.replaceChildren()
  const titles = ['起点', '交易费', '持有 / 股', '现金', '期末估值', '较原队差额']
  const header = node(table, 'div', '', 'account head')
  for (const title of titles) node(header, 'div', title)
  for (const [i, ledger] of books.entries()) {
    const original = books[0].final
    const delta = original !== null && ledger.final !== null ? ledger.final - original : null
    const end = ledger.rows.at(-1)!
    const cells = [
      interval(i),
      amount(ledger.fees),
      String(end.held),
      amount(end.cash),
      amount(ledger.final),
      i === 0 ? '基准' : delta === null ? '待核' : signed(delta),
    ]
    const row = node(table, 'div', '', 'account' + (i === index ? ' active' : ''))
    for (const [k, value] of cells.entries()) {
      const cell = node(row, 'div')
      node(cell, 'small', titles[k], 'term')
      node(cell, 'span', value, k === 5 && delta !== null && delta < 0 ? 'negative' : '')
    }
  }
  const currentValue = books[index].final
  const original = books[0].final
  show(
    'period',
    currentValue === null || original === null
      ? '期末仍有持仓且缺少收盘价，相关估值与差额留空。'
      : !index
        ? '原队不因渠道或等待档变化。'
        : interval(index) + '期末估值较原队 ' + signed(currentValue - original) + ' 元。',
  )
}

function update(recalculate = false) {
  if (!plans.length) return
  if (recalculate) books = compare(plans, Number(principal.value) as Principal, mode)
  Array.from(get('mode').children).forEach((el, i) => press(el as HTMLElement, mode === modes[i]))
  Array.from(get('side').children).forEach(el =>
    press(el as HTMLElement, side === el.getAttribute('data-side')),
  )
  renderScore()
  inspect()
  balances()
}
function jump() {
  get('review').focus({ preventScroll: true })
  get('review').scrollIntoView({ block: 'start' })
}

for (const m of modes) {
  button(get('mode'), filters[m], () => {
    mode = m
    status = null
    update(true)
  })
}
for (const s of ['all', 'buy', 'sell'] as const) {
  button(get('side'), actions[s], () => {
    side = s
    status = null
    update()
  }).dataset.side = s
}
waits.forEach((_, i) =>
  button(
    get('ranges'),
    '',
    () => {
      index = i
      status = null
      update()
    },
    'range',
  ),
)
for (const key of outcomes) {
  button(
    get('reasons'),
    '',
    () => {
      if (!plans.length) return
      status = status === key ? null : key
      update()
      jump()
    },
    'reason',
  )
}
get('clearFilter').addEventListener('click', () => {
  status = null
  side = 'all'
  update()
  jump()
})
principal.addEventListener('change', () => {
  status = null
  update(true)
})
planSelect.addEventListener('change', () => {
  current = Number(planSelect.value)
  showCase()
})
function move(offset: number) {
  const n = visible[visible.indexOf(current) + offset]
  if (n !== undefined) {
    current = n
    showCase()
  }
}
prev.addEventListener('click', () => move(-1))
next.addEventListener('click', () => move(1))

function reset() {
  generation++
  plans = []
  books = []
  visible = []
  status = null
  current = 0
  side = 'all'
  mode = 'both'
  index = 1
  principal.value = String(capitals[1])
  detail.open = false
  picker.value = ''
  get('dashboard').hidden = true
  get('reset').hidden = false
  for (const id of [
    'source',
    'scope',
    'error',
    'reviewTitle',
    'selected',
    'lead',
    'score',
    'gate',
    'total',
    'difference',
    'path',
    'finding',
    'period',
  ])
    show(id, '')
  for (const id of ['plan', 'clocks', 'ledger', 'observations', 'table']) get(id).replaceChildren()
  for (const id of ['ranges', 'reasons'])
    for (const box of get(id).children) {
      box.replaceChildren()
      box.removeAttribute('aria-label')
      box.removeAttribute('title')
      box.removeAttribute('aria-pressed')
    }
  return generation
}
function openPlans(data: Entry[], sample: boolean) {
  plans = data
  filesPanel.open = false
  show('source', sample ? 'B-LAG / 1 · 虚构样例' : '本机输入 · 匿名试算')
  show(
    'scope',
    data[0].day +
      ' 至 ' +
      data.at(-1)!.day +
      ' · ' +
      data.length +
      ' 份计划 · ' +
      data.reduce((n, p) => n + p.tape.length, 0) +
      ' 条观察',
  )
  show('reviewTitle', '逐笔核对')
  get('reset').hidden = sample
  update(true)
  get('dashboard').hidden = false
}
function example() {
  reset()
  const encoder = new TextEncoder()
  openPlans(decodePair(encoder.encode(planCsv), encoder.encode(tickCsv), sessions), true)
}
picker.addEventListener('change', async () => {
  const files = Array.from(picker.files ?? [])
  const request = reset()
  show('source', '核对两张表…')
  try {
    const entries = await loadCohort(files, sessions)
    if (generation !== request) return
    openPlans(entries, false)
    principal.focus()
  } catch (error) {
    if (request !== generation) return
    reset()
    filesPanel.open = true
    show('source', '未载入 · 当前没有结果')
    show(
      'error',
      error instanceof CohortIssue ? error.message : '无法核对文件，请重新选择两份完整的 CSV。',
    )
  }
})
function download(name: string, data: string) {
  const url = URL.createObjectURL(new Blob([data], { type: 'text/csv;charset=utf-8' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
get('getPlans').addEventListener('click', () => download('cohort-plans.csv', planCsv))
get('getTicks').addEventListener('click', () => download('cohort-prints.csv', tickCsv))
get('reset').addEventListener('click', () => {
  example()
  principal.focus()
})
window.addEventListener('pagehide', reset)
window.addEventListener('pageshow', evt => {
  if (evt.persisted || !plans.length) example()
})
example()
