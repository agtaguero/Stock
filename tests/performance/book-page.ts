import {
  BookError,
  parseBook,
  readBook,
  type BookDay,
} from '../../apps/desktop/renderer/quotes/bookInput'
import {
  clockLabel,
  lateProof,
  proofLabel,
  clockBreakdown,
  clockRange,
  receiptClocks,
  replayBook,
  samplePlan,
  reasons,
  type PlanText,
  type Finding,
  type Exclusion,
} from '../../apps/desktop/renderer/quotes/bookDelay'
import template from '../../apps/desktop/renderer/quotes/book-template.csv?raw'

function get<T extends HTMLElement = HTMLElement>(id: string) {
  const el = document.getElementById(id)
  if (!el) throw Error('Missing control')
  return el as T
}
function add(
  parent: HTMLElement,
  tag: 'p' | 'div' | 'summary' | 'details' | 'span' | 'small' | 'strong' | 'i' | 'ul' | 'li',
  label = '',
  className = '',
) {
  const child = document.createElement(tag)
  if (className) child.className = className
  if (label) child.textContent = label
  parent.append(child)
  return child
}
const tx = (id: string) => get<HTMLInputElement>(id)
const file = tx('file')
const editor = get<HTMLDetailsElement>('editor')
const form = get<HTMLFormElement>('settings')
const mode = tx('prove')
const proofFields = get('proof-fields')
const source = get('source')
const output = get('output')
const anchor = get('anchor')
const list = get('findings')
const placeholder = get('placeholder')
const problem = get('problem')
const feedback = get('feedback')
const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-min]'))
const keys = ['start', 'stop', 'limit', 'phone', 'email', 'seen'] as const
const prices = (n: number) => (n / 100).toFixed(2)
let generation = 0
let book: BookDay | null = null
let builtIn = false
let position = 1
type Result = ReturnType<typeof replayBook>
let current: { input: PlanText; first: Result; phone: Result; email: Result } | null = null

function cell(el: HTMLElement, caption: string, text: string, className: string) {
  const item = add(el, 'span', '', className)
  add(item, 'i', caption)
  item.append(document.createTextNode(text))
}

function line(
  name: string,
  subtitle: string,
  finding: Finding,
  base: number | null,
  precision: BookDay['precision'],
) {
  const details = add(list, 'details')
  const row = add(details, 'summary', '', 'reading')
  const label = add(row, 'span')
  add(label, 'strong', name)
  for (const detail of subtitle.split(' · ')) add(label, 'small', detail)
  cell(row, '起算', clockLabel(finding.from), 'from')
  const { item, price } = finding
  if (item && price !== null) {
    cell(row, '可用', clockLabel(item.visible, precision), 'when')
    cell(row, '报价', prices(price), 'price')
    cell(row, '差额', base === null ? '—' : (price > base ? '+' : '') + prices(price - base), 'delta')
  } else add(row, 'span', finding.state, 'missed')
  const why = add(details, 'div', '', 'why')
  if (item) {
    add(
      why,
      'p',
      '第 ' + item.line + ' 行 · 买一 ' + prices(item.bid!) + ' 元 / 卖一 ' + prices(item.ask!) + ' 元',
    )
    const grid = add(why, 'div', '', 'clocks')
    for (const [title, time] of [
      ['盘口', item.event],
      ['发布', item.published],
      ['接收', item.received],
      ['可用', item.visible],
    ] as const) {
      add(add(grid, 'span', title), 'strong', clockLabel(time, precision))
    }
  }
  if (finding.state === '送达未证实')
    add(why, 'p', '只有同一版委托的送达回执可以起算。已受理或已发送都不能补时间。')
  if (finding.state === '计划已失效') add(why, 'p', '等待结束时计划已过期或撤销，不再选价。')
  const excluded = Object.keys(finding.excluded) as Exclusion[]
  if (excluded.length) {
    add(why, 'p', item ? '在此之前跳过的记录，每行只列首个原因。' : '未采用的记录，每行只列首个原因。')
    const ul = add(why, 'ul')
    for (const key of excluded) {
      const { count, line } = finding.excluded[key]!
      add(ul, 'li', reasons[key] + ' · ' + count + ' 条，例见第 ' + line + ' 行')
    }
  }
}

function updateMinutes() {
  buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(i + 1 === position)))
}

function difference(phone: Finding, email: Finding, proof: boolean) {
  if (phone.from === null || email.from === null) return ''
  if (phone.from === email.from)
    return proof ? '两路在同一秒满足条件。' : '两路同秒确认，等待的起点相同。'
  const [earlier, later, name] =
    phone.from < email.from ? ([phone, email, '邮件'] as const) : ([email, phone, '手机'] as const)
  const lag = Math.abs(phone.from - email.from) / 1_000_000
  const label = proof ? name + '晚 ' + lag + ' 秒满足条件，' : name + '晚确认 ' + lag + ' 秒，'
  if (later.price === null) return label + later.state + '。'
  if (earlier.price === null) return label + '较早一路没有可比价格。'
  const diff = later.price - earlier.price
  return (
    label +
    (diff === 0
      ? '两路候选价相同。'
      : '候选价' + (diff > 0 ? '高 ' : '低 ') + prices(Math.abs(diff)) + ' 元。')
  )
}

const offset = get<HTMLDetailsElement>('offsets')
const mobile = get<HTMLSelectElement>('p-offset')
const mail = get<HTMLSelectElement>('e-offset')
const route = get<HTMLSelectElement>('offset-source')
const bands = get('bands')
const readout = get('offset-readout')
for (const control of [mobile, mail]) {
  for (let n = 0; n <= 60; n++)
    control.add(new Option(n ? '±' + n + ' 秒' : '不偏移', String(n), n === 1, n === 1))
}
function clearClocks() {
  bands.replaceChildren()
  readout.replaceChildren()
  get('p-span').textContent = ''
  get('e-span').textContent = ''
}
function drawClocks() {
  clearClocks()
  if (!book || !current?.input.proof || !offset.open || offset.hidden) return
  const pick = route.value
  if (pick !== 'first' && pick !== 'phone' && pick !== 'email' && pick !== 'none') return
  const result = receiptClocks(book, current.input, pick, {
    phone: Number(mobile.value),
    email: Number(mail.value),
  })
  get('p-span').textContent = clockRange(result.phone)
  get('e-span').textContent = clockRange(result.email)
  const row = result.rows[position - 1]
  const { verdict, lead, lines } = clockBreakdown(row, book.precision)
  add(readout, 'strong', row.minutes + ' 分钟 · ' + verdict)
  add(readout, 'span', lead)
  for (const band of lines) {
    const block = add(bands, 'div')
    add(block, 'span', '起算 ' + band.from)
    add(block, 'strong', band.quote)
    if (band.which) add(block, 'small', band.which)
  }
}
offset.addEventListener('toggle', drawClocks)
for (const control of [mobile, mail, route]) control.addEventListener('change', drawClocks)

function draw() {
  if (!book || !current) return
  const { first, phone, email } = current
  const { plan, receipt, rows } = first
  const direction = plan.side === 'buy' ? '买入看卖一' : '卖出看买一'
  get('side').textContent = direction + ' · 限价 ' + prices(plan.limit) + ' 元'
  const original = rows[0]
  const selected = rows[position]
  updateMinutes()
  placeholder.hidden = true
  output.hidden = false
  offset.hidden = !plan.proof
  drawClocks()
  anchor.replaceChildren()
  const earliest = plan.proof
    ? selected.via
      ? selected.via + ' ' + clockLabel(selected.from) + ' 起算'
      : '没有有效回执'
    : receipt.at === null
      ? receipt.route
      : receipt.route + ' ' + clockLabel(receipt.at) + ' 确认'
  add(anchor, 'strong', selected.price === null ? selected.state : prices(selected.price) + ' 元')
  add(anchor, 'span', earliest + ' · 等 ' + buttons[position - 1].dataset.min + ' 分钟')
  if (plan.proof)
    add(
      anchor,
      'small',
      (plan.proof.cut === null ? '全日复查' : '截至 ' + clockLabel(plan.proof.cut)) +
        ' · 每路都要等够时间并获证，取先满足两项的一路。',
    )
  const note = difference(phone.rows[position], email.rows[position], !!plan.proof)
  if (note) add(anchor, 'small', note)
  list.replaceChildren()
  line('原始计划', clockLabel(plan.start) + ' 生效', original, original.price, book.precision)
  line(
    '只看手机',
    plan.proof
      ? proofLabel(plan.proof.phone)
      : plan.phone === null
        ? '没有送达时刻'
        : clockLabel(plan.phone) + ' 确认',
    phone.rows[position],
    original.price,
    book.precision,
  )
  line(
    '只看邮件',
    plan.proof
      ? proofLabel(plan.proof.email)
      : plan.email === null
        ? '没有送达时刻'
        : clockLabel(plan.email) + ' 确认',
    email.rows[position],
    original.price,
    book.precision,
  )
  if (rows[5]) line('本人查看', '以手记时刻为准', rows[5], original.price, book.precision)
}

function invalidate(note: string) {
  current = null
  offset.open = false
  offset.hidden = true
  mobile.value = mail.value = '1'
  route.value = 'first'
  clearClocks()
  output.hidden = true
  anchor.replaceChildren()
  list.replaceChildren()
  get('side').textContent = ''
  placeholder.hidden = false
  placeholder.textContent = note
  feedback.hidden = true
  feedback.textContent = ''
}
function reset() {
  generation++
  book = null
  builtIn = false
  position = 1
  updateMinutes()
  editor.open = false
  form.reset()
  mode.checked = false
  proofFields.hidden = true
  get('late').hidden = true
  file.value = ''
  source.textContent = ''
  get<HTMLButtonElement>('compare').disabled = true
  problem.hidden = true
  problem.textContent = ''
  invalidate('当前没有记录。请选择自己的历史盘口，或重新打开虚构样例。')
}

function run() {
  if (!book) return false
  const input: PlanText = {
    side: tx('direction').value === 'sell' ? 'sell' : 'buy',
    start: tx('start').value,
    stop: tx('stop').value,
    limit: tx('limit').value,
    phone: tx('phone').value,
    email: tx('email').value,
    seen: tx('seen').value,
    proof: mode.checked
      ? { phone: tx('phone-proof').value, email: tx('email-proof').value, asOf: tx('cut').value }
      : undefined,
  }
  invalidate('请先核对填写的时刻和条件。')
  try {
    current = {
      input,
      first: replayBook(book, input, 'first'),
      phone: replayBook(book, input, 'phone'),
      email: replayBook(book, input, 'email'),
    }
    draw()
    return true
  } catch (e) {
    invalidate('请先核对填写的时刻和条件。')
    feedback.textContent = e instanceof BookError ? e.message : '参数未通过检查。'
    feedback.hidden = false
    return false
  }
}

async function inspect(selected: File | null, proof = false) {
  reset()
  const id = generation
  const alive = () => generation === id
  placeholder.textContent = '正在本机核对盘口…'
  try {
    const loaded = selected
      ? await readBook(selected, alive)
      : await parseBook(
          new TextEncoder().encode(template),
          Date.parse('2026-03-28T00:00:00+08:00'),
          alive,
        )
    if (!alive() || !loaded) return
    book = loaded
    builtIn = !selected
    source.textContent =
      (builtIn ? 'B 队虚构样例' : '自选文件') +
      ' · ' +
      loaded.symbol +
      ' · ' +
      loaded.date +
      ' · ' +
      loaded.items.length +
      ' 条盘口'
    get<HTMLButtonElement>('compare').disabled = false
    if (builtIn) {
      get('late').hidden = false
      for (const key of keys) tx(key).value = samplePlan[key]
      if (proof) {
        mode.checked = true
        proofFields.hidden = false
        tx('phone-proof').value = lateProof.phone
        tx('email-proof').value = lateProof.email
      }
      run()
    } else {
      placeholder.textContent = '请填写这一天的模拟条件。虚构样例的手记不会带到本人文件。'
      editor.open = true
      tx('start').focus()
    }
  } catch (e) {
    if (!alive()) return
    reset()
    problem.textContent = e instanceof BookError ? e.message : '无法读取，请重选 UTF-8 CSV。'
    problem.hidden = false
  }
}

get('late').addEventListener('click', () => {
  if (builtIn) void inspect(null, true)
})
mode.addEventListener('input', () => {
  proofFields.hidden = !mode.checked
  if (!mode.checked) for (const key of ['phone-proof', 'email-proof', 'cut']) tx(key).value = ''
})
get('sample').addEventListener('click', () => void inspect(null))
get('open').addEventListener('click', () => file.click())
get('clear').addEventListener('click', () => {
  reset()
  get('open').focus()
})
file.addEventListener('change', () => {
  const selected = file.files?.item(0)
  file.value = ''
  if (selected) void inspect(selected)
})
buttons.forEach((button, i) =>
  button.addEventListener('click', () => {
    position = i + 1
    draw()
  }),
)
form.addEventListener('input', () => {
  if (book) invalidate('条件已修改。请重新核对等待时间。')
})
form.addEventListener('submit', event => {
  event.preventDefault()
  if (run()) {
    editor.open = false
    buttons[position - 1].focus({ preventScroll: true })
    get('review').scrollIntoView({ block: 'start' })
  }
})
const text = get<HTMLTextAreaElement>('template')
text.value = template
get('select').addEventListener('click', () => {
  text.focus()
  text.select()
})
window.addEventListener('pagehide', reset)
window.addEventListener('pageshow', event => {
  if (event.persisted) reset()
})
void inspect(null)
