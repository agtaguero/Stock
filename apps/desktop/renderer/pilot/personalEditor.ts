import { choice, box, button, paragraph, title, el } from './quarterElements'
import { CohortIssue } from './cohortInput'
import { editChoice, type Personal, type Choice } from './personalInput'
import { clockText, routeName } from './viewClock'
import { choiceFromFills, FillIssue } from './personalFills'
import { confirmation, fillList, input } from './personalFillEditor'

const text = (n: number | null | undefined) => (n == null ? '' : String(n))
const price = (n: number | null | undefined) =>
  n == null ? '' : Math.floor(n / 100) + '.' + String(n % 100).padStart(2, '0')
const chosen = (node: HTMLElement) => node.querySelector('select')!.value

// Inputs are drafts until an explicit update. Do not guess a route, time, amount, or outcome.
export function editor(
  item: Personal,
  commit: (c: Choice | null, multiple?: boolean) => void,
  cancel: () => void,
) {
  const c = item.choice,
    p = item.viewed.plan
  const planLabel = p.id + ' · ' + (p.side === 'buy' ? '买入' : '卖出') + ' · 第 ' + p.revision + ' 版'
  const when = item.series + ' · ' + p.day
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
  const feeLabel = fee.root.querySelector('span')!
  const direct = box('pa-fields', filled.root, amount.root)
  const hint = paragraph('结果未知只填委托股数。未成交填 0 股和 0 元。')
  const totals = button('直接填汇总', () => switchMode(false))
  const individual = button('逐笔填成交', () => switchMode(true))
  const modes = box('pf-modes', totals, individual)
  modes.setAttribute('role', 'group')
  modes.setAttribute('aria-label', '成交填写方式')
  totals.setAttribute('aria-pressed', 'true')
  individual.setAttribute('aria-pressed', 'false')
  const content = box('pf-content', direct, hint)
  const extra = box(
    'pa-more',
    modes,
    paragraph('切换填写方式会清空成交和费用草稿。费用未知留空，确认免费填 0。'),
    ordered.root,
    fee.root,
    content,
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
      if (extra.hidden) {
        ordered.field.value = ''
        resetTransactions(false)
        feedback('已清空本次委托草稿。确认前不改变原决定。')
      }
    },
  )
  const message = paragraph('', 'pa-feedback')
  message.id = 'qr-pa-edit-status'
  message.setAttribute('role', 'status')
  const notices = box('pf-notices', message)
  const preview = box('pf-preview')
  const apply = button('记入本页', save, 'ch-open')
  const actions = box('pa-actions', apply, button('放弃修改', cancel))
  if (c) actions.append(button('此条改回未记录', () => commit(null)))
  const root = box(
    'pa-edit',
    box('ch-head', title(planLabel), el('span', 'sub', when)),
    paragraph(
      '只填过去的本人决定，时间可填 093122 或 09:31:22。切换计划、档位或文件会丢弃草稿。不会提交委托。',
    ),
    box('pa-fields', route, kind, decision.root, stamp.root),
    extra,
    notices,
    preview,
    actions,
  )
  let rows: ReturnType<typeof fillList> | undefined
  let invalid: HTMLInputElement | HTMLSelectElement | undefined

  function feedback(note: string, issue = false) {
    message.textContent = note
    message.dataset.issue = String(issue)
  }
  function invalidate() {
    if (invalid) {
      invalid.removeAttribute('aria-invalid')
      invalid.removeAttribute('aria-describedby')
      invalid = undefined
    }
    if (message.parentNode !== notices) notices.append(message)
    if (preview.childElementCount) {
      preview.replaceChildren()
      apply.hidden = false
      feedback('草稿已修改，请重新核对逐笔汇总。')
    } else if (message.textContent) feedback('')
  }
  function resetTransactions(multiple: boolean) {
    invalidate()
    for (const cell of [filled, amount, fee]) cell.field.value = ''
    rows = multiple ? fillList(p, invalidate) : undefined
    totals.setAttribute('aria-pressed', String(!multiple))
    individual.setAttribute('aria-pressed', String(multiple))
    feeLabel.textContent = multiple ? '整单交易费（元）' : '交易费（元）'
    fee.field.setAttribute('aria-label', feeLabel.textContent)
    apply.textContent = multiple ? '核对逐笔汇总' : '记入本页'
    if (rows) content.replaceChildren(rows.root)
    else content.replaceChildren(direct, hint)
  }
  function switchMode(multiple: boolean) {
    if (Boolean(rows) === multiple) return
    resetTransactions(multiple)
    feedback('已清空成交和费用草稿。放弃修改可返回原决定。')
    if (!ordered.field.value) ordered.field.focus()
    else fee.field.focus()
  }
  function problem(e: unknown) {
    feedback(e instanceof CohortIssue ? e.message : '无法核对。请检查输入。', true)
    if (e instanceof FillIssue) {
      const key = e.field
      const parent = {
        decision: decision.field,
        logged: stamp.field,
        route: route.querySelector('select')!,
        ordered: ordered.field,
        fee: fee.field,
      }
      invalid =
        key === 'time' || key === 'shares' || key === 'price' ? rows?.field(e.index, key) : parent[key]
    }
    if (invalid) {
      invalid.setAttribute('aria-invalid', 'true')
      invalid.setAttribute('aria-describedby', message.id)
      const group = invalid.closest('.qr-pf-fields')
      if (group) group.append(message)
      else invalid.closest('label')?.after(message)
      invalid.focus()
    } else message.scrollIntoView({ block: 'nearest' })
  }
  function save() {
    invalidate()
    try {
      const action = chosen(kind)
      if (action === 'order' && rows) {
        const draft = rows
        const read = () =>
          [
            chosen(route),
            decision.field.value,
            stamp.field.value,
            ordered.field.value,
            draft.read(),
            fee.field.value,
          ] as const
        const snapshot = read()
        const { choice: order, summary } = choiceFromFills(p, ...snapshot)
        const review = confirmation(
          planLabel + ' · ' + when,
          order,
          summary,
          snapshot[4].length,
          !!c,
          () => {
            if (!review.isConnected || !preview.contains(review)) return
            // Recheck even if the browser changed an input without dispatching an event.
            if (
              rows !== draft ||
              chosen(kind) !== 'order' ||
              JSON.stringify(snapshot) !== JSON.stringify(read())
            ) {
              invalidate()
              return
            }
            commit(order, true)
          },
          () => {
            invalidate()
            draft.field(0, 'time').focus()
          },
        )
        feedback('')
        preview.replaceChildren(review)
        apply.hidden = true
        review.focus()
        review.scrollIntoView({ block: 'nearest' })
        return
      }
      const amounts = action === 'order' ? [ordered, filled, amount, fee].map(x => x.field.value) : []
      commit(editChoice(p, chosen(route), action, decision.field.value, stamp.field.value, ...amounts))
    } catch (e) {
      problem(e)
    }
  }
  root.addEventListener('input', invalidate)
  root.addEventListener('change', invalidate, true)
  return root
}
