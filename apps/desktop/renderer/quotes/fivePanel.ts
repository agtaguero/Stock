import { shanghaiStamp, type OnlineQuote } from '@stock/contracts'
import { BarFileError, price4 } from './barFile'
import {
  fiveHeader,
  fiveLimit,
  ends,
  parseFive,
  compareFive,
  type FiveFile,
  type FiveDay,
} from './fiveMinute'
import { fiveExample } from './fiveExample'
import { fiveChart } from './fiveChart'

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string) {
  const element = document.createElement(tag)
  if (cls) element.className = 'five-' + cls
  if (text !== undefined) element.textContent = text
  return element
}
function box(cls: string, ...items: (Node | string)[]) {
  const node = el('div', cls)
  node.append(...items)
  return node
}
function button(label: string, action: () => void, cls = 'button') {
  const item = el('button', cls, label)
  item.type = 'button'
  item.addEventListener('click', action)
  return item
}
function details(label: string, ...content: Node[]) {
  const node = el('details', 'more')
  node.append(el('summary', '', label), ...content)
  return node
}
function field(label: string, value: string) {
  return box('field', el('span', '', label), el('b', '', value))
}
function amount(n: bigint | null) {
  if (n === null) return '—'
  return (
    (n / 10000n).toLocaleString('zh-CN') +
    '.' +
    String(n % 10000n)
      .padStart(4, '0')
      .replace(/(\d{2}.*?)0+$/, '$1')
  )
}
function status(day: FiveDay, n: number) {
  const bar = day.slots[n]
  return !bar
    ? n < day.due
      ? '缺段'
      : '未结束'
    : bar.shares === 0n
      ? '零成交'
      : bar.last > bar.open
        ? '收高'
        : bar.last < bar.open
          ? '收低'
          : '平收'
}

function rows(day: FiveDay) {
  const table = el('table', 'table')
  const head = table.createTHead().insertRow()
  for (const key of ['结束', '状态', '开', '高', '低', '收', '成交股数', '成交额（元）', '文件行'])
    head.append(el('th', '', key))
  const body = table.createTBody()
  for (const [i, bar] of day.slots.entries()) {
    const tr = body.insertRow()
    tr.append(el('th', '', ends[i]))
    for (const text of [
      status(day, i),
      price4(bar?.open),
      price4(bar?.high),
      price4(bar?.low),
      price4(bar?.last),
      bar?.shares.toLocaleString('zh-CN') ?? '—',
      amount(bar?.amount ?? null),
      bar ? String(bar.line) : '—',
    ])
      tr.append(el('td', '', text))
  }
  const scroll = box('scroll', table)
  scroll.tabIndex = 0
  scroll.setAttribute('role', 'region')
  scroll.setAttribute('aria-label', '分段明细，价格单位元')
  return details('展开 48 个区间的明细', scroll)
}

function view(root: HTMLElement, file: FiveFile, summary: string, demo: boolean, quote?: OnlineQuote) {
  const labels = file.days
  let position = labels.length - 1
  let day = labels[position]
  const prev = button('前一日', () => change(position - 1))
  const next = button('后一日', () => change(position + 1))
  const choice = el('select', 'select')
  choice.setAttribute('aria-label', '五分钟线日期')
  labels.forEach((d, i) => {
    const title =
      d.present === 0
        ? '整日缺失'
        : d.empty
          ? '有零成交'
          : d.missing
            ? '缺 ' + d.missing + ' 段'
            : d.due < 48
              ? '尚未收市'
              : '48 段'
    choice.add(new Option(d.date + ' · ' + title, String(i)))
  })
  choice.addEventListener('change', () => change(Number(choice.value)))
  const totals = box('totals')
  const hint = el('p', 'hint')
  const comparison = el('p', 'compare')
  const candle = el('canvas', 'canvas')
  const topTick = el('span', 'high')
  const bottomTick = el('span', 'low')
  const volumeTick = el('span', 'volume')
  const compact = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumSignificantDigits: 3 })
  candle.setAttribute('aria-hidden', 'true')
  const slide = el('input', 'slider')
  slide.type = 'range'
  slide.min = '0'
  slide.max = '47'
  slide.step = '1'
  slide.setAttribute('aria-label', '五分钟结束时刻')
  const point = box('point')
  point.setAttribute('role', 'status')
  point.setAttribute('aria-atomic', 'true')
  const values = box('values')
  const table = box('rows')
  const update = () => {
    const n = Number(slide.value)
    const bar = day.slots[n]
    const line = status(day, n)
    const note = ends[n] + ' · ' + line
    slide.setAttribute('aria-valuetext', note)
    point.replaceChildren(
      el('b', 'time', note),
      el('span', '', bar ? '文件第 ' + bar.line + ' 行' : '无记录'),
    )
    values.replaceChildren(
      field('开', price4(bar?.open)),
      field('高', price4(bar?.high)),
      field('低', price4(bar?.low)),
      field('收', price4(bar?.last)),
      field('成交股数', bar?.shares.toLocaleString('zh-CN') ?? '—'),
      field('成交额（元）', amount(bar?.amount ?? null)),
    )
    point.append(
      el(
        'span',
        'sr',
        bar
          ? '开 ' +
              price4(bar.open) +
              ' 高 ' +
              price4(bar.high) +
              ' 低 ' +
              price4(bar.low) +
              ' 收 ' +
              price4(bar.last) +
              ' 成交 ' +
              bar.shares +
              ' 股'
          : '',
      ),
    )
    fiveChart(candle, day, n)
  }
  slide.addEventListener('input', update)
  candle.addEventListener('click', event => {
    const rect = candle.getBoundingClientRect()
    if (!rect.width) return
    slide.value = String(
      Math.max(0, Math.min(47, Math.floor((48 * (event.clientX - rect.left)) / rect.width))),
    )
    slide.focus({ preventScroll: true })
    update()
  })
  function change(index: number) {
    if (index < 0 || index >= labels.length) return
    position = index
    day = labels[position]
    prev.disabled = index === 0
    next.disabled = index === labels.length - 1
    choice.value = String(index)
    slide.value = String(Math.max(0, day.due - 1))
    topTick.textContent = price4(day.range?.max)
    bottomTick.textContent = price4(day.range?.min)
    topTick.dataset.flat = String(day.range?.max === day.range?.min)
    bottomTick.hidden = day.range?.max === day.range?.min
    const peak = day.slots.reduce((n, v) => (v && v.shares > n ? v.shares : n), 0n)
    volumeTick.textContent = peak ? compact.format(peak) : '—'
    volumeTick.title = peak ? '最大区间成交 ' + peak.toLocaleString('zh-CN') + ' 股' : '无成交记录'
    totals.replaceChildren(
      field('已收区间', day.present + ' / ' + day.due),
      field('缺段', String(day.missing)),
      field('零成交', String(day.empty)),
      field('未结束', String(48 - day.due)),
    )
    hint.textContent = day.present
      ? '文件区间合计 ' +
        day.shares.toLocaleString('zh-CN') +
        ' 股' +
        (day.amount === null ? ' · 成交额缺项' : ' · ' + amount(day.amount) + ' 元') +
        ' · 成交区间最高 ' +
        price4(day.range?.max) +
        ' · 最低 ' +
        price4(day.range?.min) +
        (day.missing || day.due < 48 ? '。仅合计已有记录。' : '。')
      : '文件整日缺失，不推定停牌。'
    if (!demo && quote) {
      const result = compareFive(file, day, quote)
      comparison.textContent =
        (quote.degraded || quote.stale ? '在线数据已降级或使用旧缓存。' : '') +
        result.note +
        (result.online && day.daily
          ? '。在线开、高、低、收 ' +
            [result.online.open, result.online.high, result.online.low, result.online.last]
              .map(x => price4(x))
              .join(' / ') +
            '。文件合成 ' +
            [day.daily.open, day.daily.high, day.daily.low, day.daily.last]
              .map(x => price4(x))
              .join(' / ')
          : '')
    } else comparison.hidden = true
    table.replaceChildren(rows(day))
    update()
  }
  const title = box(
    'title',
    el('strong', '', file.symbol),
    el('span', 'tag', demo ? '虚构样例' : '本机文件'),
    el('span', 'meta', file.rows.toLocaleString('zh-CN') + ' 条 · ' + labels.length + ' 个开市日'),
  )
  const controls = box('controls', prev, choice, next)
  const legend = box('legend', '09:35', el('span', '', '11:30 / 13:05'), '15:00')
  const axis = box('axis', topTick, bottomTick, volumeTick)
  const plot = box('plot', box('grid', axis, candle, legend, slide), point, values)
  root.replaceChildren(
    box('top', title, controls),
    totals,
    el(
      'p',
      'hint',
      '每格 5 分钟，标记结束时刻。上图为价格，下图为成交股数。红涨绿跌，短线表示缺段，空圈表示零成交。',
    ),
    plot,
    hint,
    comparison,
    table,
    details('读取时间与文件范围', el('p', 'hint', summary)),
  )
  if (file.uncertainPeriod)
    totals.after(el('p', 'warning', '所有记录都落在 15 分钟边界。请核实源文件确为五分钟线。'))
  change(position)
  const draw = () => fiveChart(candle, day, Number(slide.value))
  const observer = new ResizeObserver(draw)
  observer.observe(candle)
  const colors = matchMedia('(prefers-color-scheme: dark)')
  colors.addEventListener('change', draw)
  return () => {
    observer.disconnect()
    colors.removeEventListener('change', draw)
  }
}

export function mountFive(root: HTMLElement, quote?: OnlineQuote) {
  let generation = 0
  let release: (() => void) | undefined
  root.classList.add('five-root')
  const select = el('input', 'input')
  select.type = 'file'
  select.accept = '.csv'
  select.hidden = true
  select.setAttribute('aria-label', '五分钟原价 CSV')
  const upload = button('选择五分钟 CSV', () => select.click(), 'primary')
  upload.dataset.first = ''
  const demo = button('查看虚构样例', () => void load())
  const message = el('p', 'message')
  message.setAttribute('role', 'status')
  const results = box('results')
  const clear = button('清空', () => {
    empty()
    upload.focus()
  })
  clear.disabled = true
  const note = el(
    'p',
    'hint',
    '只在本机查看有权使用的沪深个股原价。按上海时间读取，不上传或保存文件。区间时刻不能证明逐笔成交、报价延迟或停牌状态。',
  )
  const guide = details(
    '文件格式和适用范围',
    el(
      'p',
      'hint',
      'UTF-8 CSV，单只股票，4 MiB 以内，最多 12,000 条且首尾不超过 250 个计划开市日。账户、委托、持仓和凭证请先移除。',
    ),
    el('code', 'header', fiveHeader),
    el(
      'p',
      'hint',
      '沿用 BaoStock 五分钟列名。结束时刻为 YYYYMMDDHHMMSSsss，例如 20260327093500000。代码如 sh.600667，价格和成交额按元填，区间股数填整数，成交额未知留空，原价标记填 3。',
    ),
    el(
      'p',
      'hint',
      '选择文件时按本机时钟判断已结束的区间，之后不自动刷新。已核日历限 2025 至 2027 年。收高、收低按本段开收判断。空缺不补价。此处不用于模拟成交、模型或通知。',
    ),
  )
  function empty() {
    generation++
    release?.()
    release = undefined
    select.value = ''
    message.textContent = ''
    message.removeAttribute('data-failed')
    results.replaceChildren()
    clear.disabled = true
  }
  async function load(file?: File) {
    empty()
    const visit = generation
    const at = file ? Date.now() : Date.parse('2026-03-28T10:00:00+08:00')
    clear.disabled = false
    message.textContent = '正在本机核对区间…'
    try {
      if (file && (!file.size || file.size > fiveLimit))
        throw new BarFileError('请选择 4 MiB 以内的非空 CSV。')
      const bytes = file ? new Uint8Array(await file.arrayBuffer()) : fiveExample()
      if (generation !== visit) return
      const review = await parseFive(bytes, at, async () => {
        await new Promise<void>(accept => setTimeout(accept, 0))
        if (generation !== visit) throw new BarFileError('已取消。')
      })
      if (generation !== visit) return
      const proof =
        file && globalThis.crypto?.subtle
          ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
              .map(c => c.toString(16).padStart(2, '0'))
              .join('')
          : ''
      if (generation !== visit) return
      const info =
        (file ? '本机读取 ' : '固定演练时刻 ') +
        shanghaiStamp(at) +
        '（上海） · ' +
        review.days[0].date +
        ' 至 ' +
        review.days.at(-1)!.date +
        (file ? (proof ? ' · SHA-256 ' + proof : ' · 未计算摘要') : ' · 价格、记录和时刻均为虚构')
      message.textContent = file ? '文件已在本机读取。' : '虚构样例不与真实报价比较。'
      release = view(results, review, info, !file, quote)
      // Keep the chart in view after selection, without displacing an outer dialog.
      const container = root.closest<HTMLElement>('.sheet-body')
      if (container)
        container.scrollTop +=
          results.getBoundingClientRect().top - container.getBoundingClientRect().top - 12
      else results.scrollIntoView({ block: 'start' })
    } catch (error) {
      if (generation !== visit) return
      empty()
      message.dataset.failed = 'yes'
      message.textContent =
        error instanceof BarFileError ? error.message : '文件未能读取。请检查本机文件和编码。'
    }
  }
  select.addEventListener('change', () => {
    const file = select.files?.[0]
    select.value = ''
    if (file) void load(file)
  })
  root.replaceChildren(box('actions', select, upload, demo, clear), note, guide, message, results)
  if (quote)
    guide.before(
      el(
        'p',
        'hint',
        '已有 ' +
          quote.symbol +
          ' 原价。只与同一股票、早于请求日且 48 段均有成交的记录比对。不会发起查询。',
      ),
    )
  window.addEventListener('pagehide', empty)
  return () => {
    window.removeEventListener('pagehide', empty)
    empty()
    root.replaceChildren()
  }
}
