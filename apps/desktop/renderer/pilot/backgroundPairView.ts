import { box, button, choice, el, paragraph, yen } from './quarterElements'
import { clock } from './backgroundLedger'
import { methods, type Selection } from './backgroundOrder'
import {
  alternatives,
  firstExample,
  indices,
  paired,
  secondExample,
  slots,
  type Part,
} from './backgroundPair'

const via = { phone: '仅手机', email: '仅邮件', both: '两路取早' }
const pieces: Record<Part, string> = {
  'phone-accept': '手机受理',
  'phone-proof': '手机证明',
  'email-accept': '邮件受理',
  'email-proof': '邮件证明',
}
const status = { unknown: '尚无记录', accepted: '还缺证明', proof: '还缺受理', confirmed: '已证实送达' }
const note = (text: string) => paragraph(text, 'bg-note')
const cap = (text: string) => el('span', 'bg-eyebrow', text)
const when = (s: number | null) => (s === null ? '—' : clock(s))
const names = { phone: '手机', email: '邮件' }
const orderLabel = (i: number) =>
  String(i + 1).padStart(2, '0') + ' · ' + alternatives[i]!.map(k => pieces[k]).join(' → ')
export function paintRows(
  cells: HTMLElement,
  rows: ReturnType<typeof paired>['rows'],
  noStart = '未证实',
) {
  const row = (...nodes: HTMLElement[]) => box('pair-row', ...nodes)
  cells.replaceChildren(
    row(cap('等候'), cap('起算'), cap('候选时刻'), cap('卖一 / 元')),
    ...rows.map(r =>
      row(
        el('span', '', r.wait + ' 分'),
        el('span', '', when(r.start)),
        el('span', '', when(r.at)),
        el(
          'b',
          '',
          r.price === null
            ? r.start === null
              ? noStart
              : r.label === '计划已失效'
                ? '已失效'
                : '无报价'
            : yen(r.price),
        ),
      ),
    ),
  )
}

export function pairPanel(message: HTMLElement, controls: HTMLElement, result: HTMLElement) {
  let index = firstExample
  let count = 2
  let method: Selection = 'both'
  message.textContent = '服务受理和送达证明到达的顺序不同。后台重启后，哪一路能开始计时？'
  const options = choice('预设顺序 · 共 24 种', indices, index, orderLabel, i => {
    index = i
    draw()
  })
  const scope = choice(
    '等待按哪一路计算',
    methods,
    method,
    k => via[k],
    v => {
      method = v
      draw()
    },
  )
  const buttons = slots.slice(1).map((s, i) => button('', () => show(i + 1), 'pair-step'))
  const reset = button('回到开头', () => show(0))
  const next = button('下一份', () => show(count + 1))
  const prev = button('上一份', () => show(count - 1))
  const fast = button('第 74 秒齐', () => example(firstExample))
  const late = button('第 75 秒齐', () => example(secondExample))
  const mark = el('strong')
  const line = box('sec-control', cap('测试回执'), mark)
  controls.append(
    box('bg-wide', options),
    box(
      'bg-wide',
      line,
      box('pair-track', ...buttons),
      box('pair-advance', reset, prev, next),
      note('按上方顺序逐份查看。第 2 份写入后重启后台，保留此前记录。'),
    ),
    box(
      'bg-wide',
      scope,
      box('sec-jumps', fast, late),
      note('点上面两个示例，比较同一张手机证明晚 1 秒配齐的影响。'),
    ),
    box(
      'bg-wide',
      note(
        'B-TEST 1.0 · 2025-12-30 上海时间。限买 20.50 元。受理和证明要属于同一路、同一次交接。两份齐全才能确认送达，无法证明已读。',
      ),
    ),
  )
  const now = el('h4', 'bg-time')
  const states = box('bg-twins')
  const title = el('b')
  const original = note('')
  const cells = box('pair-table')
  const detail = note('')
  result.replaceChildren(now, states, box('pair-title', title, original), cells, detail)
  function show(n: number) {
    count = Math.min(4, Math.max(0, n))
    draw()
  }
  function example(i: number) {
    index = i
    method = 'both'
    options.querySelector('select')!.value = String(i)
    scope.querySelector('select')!.value = method
    show(3)
  }
  function draw() {
    const { now: time, states: current, rows, original: base } = paired(index, count, method)
    mark.textContent = '已收 ' + count + ' / 4'
    prev.disabled = reset.disabled = count === 0
    next.disabled = count === 4
    buttons.forEach((b, i) => {
      const name = pieces[alternatives[index]![i]!]
      const label = (i < count ? '已收' : '预设') + ' · ' + slots[i + 1] + ' 秒'
      b.setAttribute('aria-pressed', String(i + 1 === count))
      b.dataset.seen = String(i < count)
      b.replaceChildren(el('span', '', label), el('b', '', name))
    })
    now.textContent = '截至 ' + clock(time) + ' · ' + (count < 2 ? '重启前' : '已重启')
    states.replaceChildren(
      ...current.map(s => {
        const fact = box(
          'bg-card',
          cap(names[s.channel]),
          el('b', 'bg-state', status[s.state]),
          note('受理 ' + when(s.accepted)),
          note('证明 ' + when(s.proof)),
          note('送达 ' + when(s.delivered)),
          note('确认 ' + when(s.known)),
        )
        fact.dataset.ok = String(s.known !== null)
        return fact
      }),
    )
    title.textContent = via[method] + ' · 假设此后不再补证'
    original.textContent =
      '算到 09:55:00 撤销。原队首笔候选为 ' + clock(base.at) + ' 的 ' + yen(base.price) + ' 元。'
    paintRows(cells, rows)
    const one = rows[0]!
    const start = one.start
    detail.textContent =
      start === null
        ? '选中的渠道还没有配齐回执。缺项留空，不重新发送。'
        : '等 1 分钟，以' +
          one.via.map(ch => (ch === 'phone' ? '手机' : '邮件')).join('和') +
          '为准。' +
          (start === 75
            ? '起算与 09:31:15 的报价同秒，跳到下一笔合格报价。'
            : start > 75
              ? '起算时已错过 09:31:15 的报价。'
              : '09:31:15 的报价在起算之后，可以列为候选。') +
          '候选不代表成交。'
  }
  draw()
}
