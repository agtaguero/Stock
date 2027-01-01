import { choice, box, button, el, paragraph, title } from './quarterElements'
import { CohortIssue } from './cohortInput'
import { editChoice, type Personal, type Choice } from './personalInput'
import { clockText, routeName } from './viewClock'

const text = (n: number | null | undefined) => (n == null ? '' : String(n))
const price = (n: number | null | undefined) =>
  n == null ? '' : Math.floor(n / 100) + '.' + String(n % 100).padStart(2, '0')

function input(label: string, value: string, example: string, money = false) {
  const root = el('label', 'vc-label')
  const field = el('input')
  field.type = 'text'
  field.inputMode = money ? 'decimal' : 'numeric'
  field.setAttribute('aria-label', label)
  field.autocomplete = 'off'
  field.spellcheck = false
  field.placeholder = example
  field.value = value
  root.append(el('span', 'sub', label), field)
  return { field, root }
}

// Inputs are drafts until an explicit update. Do not guess a route, time, amount, or outcome.
export function editor(item: Personal, commit: (c: Choice | null) => void, cancel: () => void) {
  const c = item.choice,
    p = item.viewed.plan
  const route = choice<'' | 'phone' | 'email'>(
    '本人参考渠道',
    ['', 'phone', 'email'],
    c?.route ?? '',
    v => (v ? routeName[v] : '请选择'),
    () => {},
  )
  const decision = input('决定时间', c ? clockText(c.decision) : '', '时分秒')
  const stamp = input('记下决定', c ? clockText(c.logged) : '', '时分秒')
  const ordered = input('自记委托股数', text(c?.ordered), '股')
  const filled = input('自记成交股数', text(c?.filled), '待核留空')
  const amount = input('不含费成交额（元）', price(c?.amount), '待核留空', true)
  const fee = input('交易费（元）', price(c?.fee), '未知留空', true)
  const extra = box(
    'pa-more',
    ordered.root,
    filled.root,
    amount.root,
    fee.root,
    paragraph('结果未知只填委托股数。未成交填 0 股和 0 元。费用未知留空，确认免费填 0。'),
  )
  const options = { '': '请选择', skip: '决定不操作', order: '自记已有委托' } as const
  extra.hidden = c?.ordered == null
  const kind = choice<keyof typeof options>(
    '决定类别',
    ['', 'skip', 'order'],
    c ? (c.ordered === null ? 'skip' : 'order') : '',
    k => options[k],
    v => {
      extra.hidden = v !== 'order'
    },
  )
  const message = paragraph(
    '只核对本页的匿名记录。更改前请核对方向和版本。换页会清除草稿。',
    'pa-feedback',
  )
  message.setAttribute('role', 'status')
  const chosen = (node: HTMLElement) => node.querySelector('select')!.value
  const apply = button(
    '记入本页',
    () => {
      try {
        const action = chosen(kind)
        const amounts = action === 'order' ? [ordered, filled, amount, fee].map(x => x.field.value) : []
        const value = editChoice(
          p,
          chosen(route),
          action,
          decision.field.value,
          stamp.field.value,
          ...amounts,
        )
        commit(value)
      } catch (e) {
        message.textContent = e instanceof CohortIssue ? e.message : '无法核对。请检查输入。'
        message.dataset.issue = 'true'
      }
    },
    'ch-open',
  )
  const actions = box('pa-actions', apply, button('放弃修改', cancel))
  if (c) actions.append(button('此条改回未记录', () => commit(null)))
  return box(
    'pa-edit',
    title(
      p.id + ' · ' + p.day + ' · 第 ' + p.revision + ' 版 · ' + (p.side === 'buy' ? '买入' : '卖出'),
    ),
    paragraph('只填写过去的决定，时间可填 093122 或 09:31:22。不会提交任何委托。'),
    box('pa-fields', route, kind, decision.root, stamp.root),
    extra,
    message,
    actions,
  )
}
