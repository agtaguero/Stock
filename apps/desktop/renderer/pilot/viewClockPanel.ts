import { box, button, el, paragraph, title } from './quarterElements'
import { readPanel } from './channelReadView'
import { CohortIssue } from './cohortInput'
import {
  clockText,
  fromTimes,
  joined,
  localReading,
  routeName,
  routes,
  serialize,
  type Line,
  type Notebook,
  type Route,
} from './viewClock'

export type SaveNotes = (csv: string, blank: boolean) => void
const proofText = (line: Line, route: Route) => {
  const proof = line.plan?.[route]
  if (!proof) return '单张手记 · 未核对送达'
  if (proof.known === null) return '送达未证实 · 手记不能补证'
  if (proof.delivered === null) return '失败 · 不填本路'
  return '送达 ' + clockText(proof.delivered) + '　获证 ' + clockText(proof.known)
}

function editor(line: Line, route: Route, sample: boolean, changed: () => void) {
  const name = routeName[route]
  const proof = line.plan?.[route]
  const blocked = proof?.known != null && proof.delivered === null
  const old = line[route]
  const card = box('vc-card')
  card.setAttribute('role', 'group')
  card.setAttribute('aria-label', name + '手记')
  const state = el('span', 'vc-state')
  const help = paragraph(proofText(line, route))
  const msg = paragraph('', 'vc-feedback')
  msg.setAttribute('role', 'status')
  const field = (label: string, initial?: number) => {
    const input = el('input')
    input.type = 'text'
    input.inputMode = 'numeric'
    input.autocomplete = 'off'
    input.spellcheck = false
    input.placeholder = '时分秒'
    input.setAttribute('aria-label', name + label)
    if (initial !== undefined) input.value = clockText(initial)
    input.disabled = blocked
    const holder = el('label', 'vc-label', label)
    holder.append(input)
    return { holder, input }
  }
  const a = field('看到', old?.seen),
    b = field('记下', old?.recorded)
  const invalid = (reason: string) => {
    msg.textContent = reason
    msg.dataset.issue = 'true'
  }
  const stamp = button('此刻看到并记下', () => {
    try {
      const value = localReading(line.day, Date.now())
      if (!a.input.value) a.input.value = value
      b.input.value = value
      changed()
    } catch (error) {
      invalid(error instanceof CohortIssue ? error.message : '请核对本机时间')
    }
  })
  const clear = button('清除' + name + '时刻', () => {
    a.input.value = b.input.value = ''
    changed()
    a.input.focus()
  })
  const actions = box('vc-actions')
  if (!sample) actions.append(stamp)
  actions.append(clear)
  card.append(box('vc-top', title(name), state), help, box('vc-pair', a.holder, b.holder))
  if (!blocked) card.append(actions)
  card.append(msg)
  for (const input of [a.input, b.input]) input.addEventListener('input', changed)
  return {
    card,
    sync: () => {
      const seen = a.input.value,
        recorded = b.input.value
      stamp.disabled = blocked || !!recorded
      stamp.textContent = seen ? '此刻记下' : '此刻看到并记下'
      clear.disabled = blocked || (!seen && !recorded)
      msg.dataset.issue = 'false'
      msg.textContent = ''
      state.textContent = blocked ? '不可填' : '空白'
      line[route] = null
      try {
        const result = fromTimes(line, route, seen, recorded)
        for (const input of [a.input, b.input]) input.removeAttribute('aria-invalid')
        if (result) {
          line[route] = result
          const late = !!line.plan && result.recorded >= line.plan.stop
          state.textContent = late ? '记下时已截止' : '已填写'
          msg.textContent =
            clockText(result.seen) +
            ' 看到，' +
            clockText(result.recorded) +
            ' 记下' +
            (late ? ' · 仅事后保留' : '')
        }
        return true
      } catch (e) {
        state.textContent = '待核对'
        for (const input of [a.input, b.input]) input.setAttribute('aria-invalid', 'true')
        invalid(e instanceof CohortIssue ? e.message : '请核对两项时刻')
        return false
      }
    },
  }
}

export function clockPanel(book: Notebook, sample: boolean, save?: SaveNotes) {
  const root = box('vc')
  const complete = !!book.lines[0].plan
  const step = el('select', 'vc-days')
  step.setAttribute('aria-label', '手记日期与计划')
  const slots = book.lines.map((_, i) => {
    const option = el('option')
    option.value = String(i)
    step.append(option)
    return option
  })
  let index = sample
    ? Math.max(
        0,
        book.lines.findIndex(l => l.id === 'P009'),
      )
    : 0
  const scope = paragraph('', 'vc-count')
  const subtitle = paragraph('', 'vc-note')
  const before = button('上一份', () => select(index - 1))
  const after = button('下一份', () => select(index + 1))
  const cards = box('vc-cards')
  const status = paragraph('', 'vc-status')
  status.setAttribute('role', 'status')
  const output = box('vc-output')
  const actions = box('vc-actions')
  const show = (blank: boolean) => {
    const data = serialize(book, blank)
    const label = blank ? '空白手记 CSV' : '已填手记 CSV'
    const area = el('textarea', 'vc-csv')
    area.readOnly = true
    area.value = data
    area.rows = 5
    area.setAttribute('aria-label', label)
    area.spellcheck = false
    const menu = box(
      'vc-actions',
      button('全选文本', () => {
        area.focus()
        area.select()
      }),
    )
    if (save) menu.append(button('下载' + label, () => save(data, blank), 'ch-open'))
    menu.append(
      button('收起文本', () => {
        output.replaceChildren()
        ;(blank ? empty : filled).focus()
      }),
    )
    output.replaceChildren(
      title(label),
      paragraph(
        (blank ? '保留组号、编号、修订和日期。' : '只含本表编号、日期和两路时刻。') +
          '只在自己的设备间转移。清除本页不会删除你已另存的副本。',
      ),
      area,
      menu,
    )
    output.scrollIntoView({ block: 'nearest' })
  }
  const empty = button('生成空白表', () => show(true))
  const filled = button('生成手记表', () => show(false), complete ? 'button' : 'ch-open')
  const review = button(
    '用这份手记复盘',
    () => {
      output.replaceChildren(readPanel(joined(book), sample))
      output.scrollIntoView({ block: 'start' })
      output.querySelector<HTMLElement>('select,button')?.focus({ preventScroll: true })
    },
    'ch-open',
  )
  if (complete) actions.append(review)
  actions.append(filled, empty)
  let controls: ReturnType<typeof editor>[] = []
  function refresh() {
    output.replaceChildren()
    const valid = controls.map(c => c.sync()).every(Boolean)
    let phone = 0,
      email = 0
    book.lines.forEach((line, i) => {
      if (line.phone) phone++
      if (line.email) email++
      slots[i].textContent =
        line.day +
        ' · ' +
        line.id +
        ' / ' +
        line.revision +
        (line.phone ? ' · 手机' : '') +
        (line.email ? ' · 邮件' : '')
    })
    step.disabled = !valid
    before.disabled = !valid || index === 0
    after.disabled = !valid || index === book.lines.length - 1
    empty.disabled = filled.disabled = review.disabled = !valid
    scope.textContent =
      (sample ? '虚构示例' : '本人填写') +
      ' · ' +
      book.series +
      ' · ' +
      (index + 1) +
      ' / ' +
      book.lines.length
    status.textContent = valid
      ? '已填手机 ' +
        phone +
        ' 份，邮件 ' +
        email +
        ' 份。' +
        (complete ? '复盘按原计划总数计算。' : '单表只记录时刻，带回计划与逐笔页才能复盘。')
      : '请先修正或清空本路，再换日期、生成表格或复盘。'
  }
  function select(i: number) {
    index = i
    step.value = String(i)
    const line = book.lines[i]
    subtitle.textContent =
      '北京时间 · ' +
      (line.plan ? '计划截止 ' + clockText(line.plan.stop) + '。' : '') +
      '填六位时分秒，如 093022。没有记录就留空。'
    controls = routes.map(route => editor(line, route, sample, refresh))
    cards.replaceChildren(...controls.map(c => c.card))
    refresh()
  }
  step.addEventListener('change', () => select(step.selectedIndex))
  root.append(
    box('vc-head', scope, box('vc-nav', before, step, after), subtitle),
    cards,
    box(
      'vc-tail',
      status,
      actions,
      paragraph(
        '看到和记下要成对填写，最晚 23:00:00。' +
          (sample ? '' : '「此刻」读取本机北京时间。') +
          '改动后请重新复盘或生成。手记不证明送达。',
      ),
    ),
    output,
  )
  select(index)
  return root
}
