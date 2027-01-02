import type { Entry } from './cohortInput'
import { line } from './channelView'
import type { Choice } from './personalInput'
import { maxFills, type FillDraft, type FillSummary } from './personalFills'
import { box, button, el, paragraph, title, yen } from './quarterElements'
import { clockText, routeName } from './viewClock'

export function input(label: string, value: string, example: string, money = false) {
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

// Each row has only three anonymous inputs. The parent editor owns the plan and the single order fee.
export function fillList(plan: Entry, invalidate: () => void) {
  const list = box('pf-list')
  const count = el('span', 'pf-count')
  count.setAttribute('role', 'status')
  const rows: ReturnType<typeof newRow>[] = []
  const add = button('添加一笔', () => {
    if (rows.length >= maxFills) return
    invalidate()
    const row = newRow()
    rows.push(row)
    list.append(row.root)
    numberRows()
    row.fields.time.focus()
  })
  function newRow() {
    const time = input('成交时间', '', '时分秒')
    const shares = input('成交股数', '', '股')
    const price = input('单价（元）', '', '元 / 股', true)
    const label = el('b', 'pf-index')
    const remove = button(
      '删除',
      () => {
        const i = rows.findIndex(item => item.root === root)
        if (i < 0) return
        invalidate()
        if (rows.length === 1) {
          for (const field of Object.values(rows[0].fields)) field.value = ''
        } else {
          rows.splice(i, 1)
          root.remove()
        }
        numberRows()
        rows[Math.min(i, rows.length - 1)].fields.time.focus()
      },
      'pf-delete',
    )
    const root = box(
      'pf-row',
      box('ch-head', label, remove),
      box('pf-fields', time.root, shares.root, price.root),
    )
    root.setAttribute('role', 'group')
    return {
      root,
      label,
      remove,
      fields: { time: time.field, shares: shares.field, price: price.field },
    }
  }
  function numberRows() {
    rows.forEach(({ root, label, remove, fields }, i) => {
      const name = '第 ' + (i + 1) + ' 笔'
      label.textContent = name
      root.setAttribute('aria-label', name + '成交')
      remove.textContent = rows.length === 1 ? '清空' : '删除'
      remove.setAttribute('aria-label', remove.textContent + name)
      fields.time.setAttribute('aria-label', name + '成交时间')
      fields.shares.setAttribute('aria-label', name + '成交股数')
      fields.price.setAttribute('aria-label', name + '成交单价（元）')
    })
    count.textContent = rows.length + ' / ' + maxFills + ' 笔'
    add.disabled = rows.length >= maxFills
  }
  rows.push(newRow())
  list.append(rows[0].root)
  numberRows()
  const root = box(
    'pf-input',
    box('ch-head', title('同一笔委托的成交'), count),
    paragraph(
      '按时间先后填写，从本人决定当秒到当日 23:00:00。模拟起点和截止只影响对照。时刻不证明可交易。单价每股 ' +
        yen(plan.low).replaceAll(',', '') +
        ' 至 ' +
        yen(plan.high).replaceAll(',', '') +
        ' 元，最多两位小数。',
    ),
    list,
    add,
  )
  return {
    root,
    read: (): FillDraft[] =>
      rows.map(({ fields }) => ({
        time: fields.time.value,
        shares: fields.shares.value,
        price: fields.price.value,
      })),
    field: (i: number, key: keyof FillDraft) => rows[i]?.fields[key],
  }
}

export function confirmation(
  identity: string,
  order: Choice,
  summary: FillSummary,
  count: number,
  previous: boolean,
  apply: () => void,
  revise: () => void,
) {
  const primary = button('确认汇总并记入本页', apply, 'ch-open')
  const review = box(
    'pf-review',
    box(
      'ch-head',
      title('逐笔汇总 · 待确认'),
      el('strong', '', summary.state === 'partial' ? '部分成交' : '全部成交'),
    ),
    paragraph(identity),
    line('参考渠道', routeName[order.route]),
    line('决定 / 记下', clockText(order.decision) + ' / ' + clockText(order.logged)),
    line(
      '委托 / 成交（股）',
      order.ordered?.toLocaleString('zh-CN') + ' / ' + summary.filled.toLocaleString('zh-CN'),
    ),
    line(count + ' 笔不含费成交额', yen(summary.amount) + ' 元'),
    line('未扣费均价', (summary.averageMilli / 1000).toFixed(3) + ' 元 / 股'),
    line('整单交易费', summary.fee === null ? '待核' : yen(summary.fee) + ' 元'),
    paragraph((previous ? '确认将替换本行已记的决定。' : '') + '本页只保留汇总，逐笔草稿随即清除。'),
    box('pa-actions', primary, button('返回修改逐笔', revise)),
  )
  review.tabIndex = -1
  review.setAttribute('role', 'group')
  review.setAttribute('aria-label', '待确认的逐笔汇总')
  return review
}
