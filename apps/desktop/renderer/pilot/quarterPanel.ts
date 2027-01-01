// Mounted on demand in a desktop tab or a sealed, standalone local document.
import { capitals, modes, type Mode, type Principal } from './cohortLedger'
import { sample, demoCosts } from './quarterSample'
import { mountCheck } from './quarterCheck'
import { renderResults } from './quarterResults'
import { box, button, choice, details, el, paragraph } from './quarterElements'
import {
  beforeQuarter,
  decodeAccounts,
  decodeCosts,
  finished,
  loadFile,
  unknown,
  header,
  costHeader,
} from './quarterInput'
import { ReviewError, requireOk, type Costs, type Review, type Book } from './quarterLedger'

const modeName = { both: '两路最早可用', phone: '仅手机', email: '仅邮件' }

function upload(label: string, load: (file: File) => void) {
  const select = el('input')
  select.type = 'file'
  select.accept = '.csv'
  select.setAttribute('aria-label', label)
  select.hidden = true
  const open = button(label, () => select.click())
  select.addEventListener('change', () => {
    const file = select.files?.[0]
    select.value = ''
    if (file) load(file)
  })
  return { select, open }
}
function check(text: string, onChange: () => void) {
  const root = el('label', 'check')
  const input = el('input')
  input.type = 'checkbox'
  input.autocomplete = 'off'
  input.addEventListener('change', onChange)
  root.append(input, el('span', '', text))
  return { input, root }
}
function instructions() {
  return details(
    '怎样填两份本机 CSV？',
    paragraph(
      '① 日结表按下列表头填写。UTF-8，每份不超过 256 KiB。仅限已结束的 2025 到 2027 年季度。季度写 2026Q4 这样的代号。每个账户用一行 OPEN 填期初本金，同一行后四列留空。另为各开市日各写一行，日期格式为 YYYY-MM-DD。',
    ),
    el('code', '', header),
    paragraph(
      'BASE 是基准，ME 是本人。可另加 A、B、C、D 和 B1、B5、B15、B30。净资产、收盘持仓市值和当日交易费按元填，零要明确填 0。后两列是当日全部计划数、有成交的计划数，可以一起留空。不接受负数、杠杆或跨季记录。',
    ),
    paragraph(
      '② 开销表只录同一季的实际支付。每笔用唯一匿名编号 X001 到 X999，首次修订为 1，更正时递增并填写新总额。既有订阅填 existing，其他类别用 data、model、notice、infra。没有支出的类别也请显式填 0。空白金额待核。',
    ),
    el('code', '', costHeader),
    paragraph(
      '相同编号和修订的同值行去重，金额冲突或修订断号会拒绝。不同编号是否对应同一笔支出需要本人核对。不要填写姓名、地址、账号、持仓明细或密钥。',
    ),
  )
}

export function mountQuarter(host: HTMLElement, readOnly = false) {
  const root = el('div', 'root')
  const previous = box('toolbar')
  const body = box('body')
  const stage = box('results')
  const message = paragraph('', 'notice')
  message.setAttribute('role', 'status')
  const badge = el('span', 'tag')
  let ticket = 0
  let dispose = () => {}
  let review: Review | undefined
  let passed: Costs = { ...unknown }
  let privateMode = false
  let capital: Principal = 200000
  let mode: Mode = 'both'
  const current = (fallback: Book) =>
    (stage.querySelector<HTMLSelectElement>('.qr-top select')?.value as Book | undefined) ?? fallback

  function reset() {
    ticket++
    dispose()
    dispose = () => {}
    review = undefined
    passed = { ...unknown }
    message.textContent = ''
    stage.replaceChildren()
    body.replaceChildren()
  }
  function showDemo() {
    reset()
    checkBuy.hidden = false
    checkBuy.textContent = '买前仓位检查'
    checkBuy.setAttribute('aria-pressed', 'false')
    privateMode = false
    badge.textContent = '虚构季度 · 不外发'
    toggle.textContent = '用本机记录'
    const controls = box(
      'controls',
      choice(
        '期初本金',
        capitals,
        capital,
        value => (value === 1000000 ? '100 万元 · 回归' : value / 10000 + ' 万元'),
        value => {
          capital = value
          preview()
        },
      ),
      choice(
        '延迟路径',
        modes,
        mode,
        m => modeName[m],
        value => {
          mode = value
          preview()
        },
      ),
    )
    const intro = paragraph('Q-LAG / 1 是独立的虚构练习。每档各有账本。买卖都要等本渠道送达并拿到凭证。')
    function preview() {
      const previous = current('B1')
      dispose()
      const data = sample(capital, mode)
      dispose = renderResults(stage, data, demoCosts, true, true, previous)
    }
    body.append(controls, intro)
    preview()
  }

  function showPrivate() {
    if (readOnly) return
    reset()
    checkBuy.hidden = true
    privateMode = true
    badge.textContent = '仅此页 · 不保存'
    toggle.textContent = '清除并看演练'
    const proof = el('input')
    proof.type = 'date'
    proof.autocomplete = 'off'
    proof.setAttribute('aria-label', '基准事先登记日期')
    const when = el('label', 'choice')
    when.append(el('span', 'sub', '基准事先登记日期'), proof)
    const risk = check('同一期间与风险预算，事先登记了基准。', update)
    const money = check('无外部资金流，净资产已扣交易费，未扣项目开销。', update)
    const noDup = check('新增开销都已支付，同一笔没有分配多个编号。', update)
    const gate = box('checks', when, risk.root, money.root, noDup.root)
    const state = paragraph('', 'check-state')
    state.setAttribute('role', 'status')
    const erase = button('清空记录', () => {
      showPrivate()
      body.querySelector('button')?.focus()
    })
    const load = upload('选择日结表', file => {
      void accept(file, true)
    })
    const bills = upload('选择开销表', file => {
      void accept(file, false)
    })
    const overview = paragraph('请先选择本季度的日结表。已有样例和上次所选文件都已清除。')
    const billSummary = paragraph('')
    const inputs = box('files', load.open, load.select, bills.open, bills.select, erase)
    const panel = box(
      'import',
      paragraph('本机核对，不发给模型。换文件、离开此页或返回演练会清除相应记录。'),
      inputs,
      overview,
      billSummary,
      gate,
      state,
      instructions(),
    )
    panel.setAttribute('aria-label', '个人账表核对')
    body.append(panel)
    bills.open.disabled = true
    gate.hidden = true
    noDup.input.disabled = true
    proof.addEventListener('input', update)

    function update() {
      const previous = current('ME')
      dispose()
      dispose = () => {}
      state.textContent = ''
      if (!review || !privateMode) return
      const dateOk = beforeQuarter(review.period, proof.value)
      const same = dateOk && risk.input.checked && money.input.checked
      state.textContent = !dateOk
        ? '登记日期须早于本季首个自然日。'
        : !same
          ? '确认同口径条件后才算相对差额。'
          : !noDup.input.checked
            ? '未核对项目开销，净增量留空。'
            : '已按本人声明核对。缺项与超限仍会拦下比较。'
      dispose = renderResults(stage, review, passed, same, noDup.input.checked, previous)
    }
    async function accept(file: File, accounts: boolean) {
      const version = ++ticket
      message.textContent = '正在本机核对…'
      noDup.input.checked = false
      noDup.input.disabled = true
      passed = { ...unknown }
      billSummary.textContent = ''
      if (accounts) {
        review = undefined
        gate.hidden = true
        bills.open.disabled = true
        overview.textContent = ''
        risk.input.checked = false
        money.input.checked = false
        proof.value = ''
      }
      update()
      try {
        const raw = await loadFile(file)
        if (version !== ticket || !privateMode) return
        if (accounts) {
          const value = decodeAccounts(raw)
          requireOk(finished(value.period, Date.now()), '只核对按上海日期已经结束的季度。')
          review = value
          overview.textContent =
            value.period +
            ' · 已读取 ' +
            Object.keys(value.accounts).length +
            ' 个账户。金额以元为单位，仅使用本次所选文件。'
          bills.open.disabled = false
          gate.hidden = false
        } else if (review) {
          const data = decodeCosts(raw, review.period)
          passed = data.costs
          noDup.input.disabled = false
          billSummary.textContent =
            '开销 ' +
            data.items +
            ' 项，已更正 ' +
            data.corrected +
            ' 项，忽略重复 ' +
            data.duplicates +
            ' 行。'
        }
        message.textContent = ''
      } catch (err) {
        if (version !== ticket || !privateMode) return
        message.textContent = err instanceof ReviewError ? err.message : '本次读取失败，请检查文件格式。'
      }
      update()
    }
  }
  const toggle = button('用本机记录', () => {
    if (privateMode) showDemo()
    else showPrivate()
  })
  const checkBuy = button('买前仓位检查', () => {
    if (checkBuy.getAttribute('aria-pressed') === 'true') {
      showDemo()
      return
    }
    reset()
    badge.textContent = '买前对照 · 虚构季度'
    checkBuy.textContent = '返回季度账本'
    checkBuy.setAttribute('aria-pressed', 'true')
    dispose = mountCheck(stage, capital, mode)
  })
  const options = box('controls', checkBuy)
  previous.append(badge, options)
  if (!readOnly) options.append(toggle)
  root.append(previous, body, message, stage)
  host.replaceChildren(root)
  showDemo()
  const leave = () => {
    if (privateMode) showPrivate()
  }
  window.addEventListener('pagehide', leave)
  return () => {
    window.removeEventListener('pagehide', leave)
    reset()
    host.replaceChildren()
  }
}
