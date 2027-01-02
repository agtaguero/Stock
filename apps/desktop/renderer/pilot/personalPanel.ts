import {
  compareActions,
  priceDelta,
  reasons,
  type Check,
  type State,
  type PersonalTrial,
} from './personalActions'
import { decisionCsv, type Personal } from './personalInput'
import { editor } from './personalEditor'
import { routeName } from './viewClock'
import { reviewGrid, caseCard } from './channelReadView'
import { clock, line, strip } from './channelView'
import { box, button, details, el, paragraph, title, yen } from './quarterElements'
import type { Selection } from './cohortLedger'

const state: Record<State, string> = {
  blank: '未记录',
  skip: '决定不操作',
  pending: '结果待核',
  unfilled: '委托未成交',
  partial: '部分成交',
  complete: '全部成交',
}
const why: Record<Check, string> = {
  blank: '没有本人记录',
  unissued: '原队未委托',
  channel: '未选本人所记渠道',
  failed: '本路投递失败',
  unconfirmed: '本路送达未证实',
  unseen: '缺本路查看手记',
  expired: '本路截止前条件不齐',
  after: '决定已到截止',
  early: '决定早于本路起点',
  same: '决定与起点同秒',
  late: '决定记下太晚',
  other: '另一路先满足',
  paired: '同路可核对',
}
const asAmount = (n: number | null) => (n === null ? '待核' : yen(n) + ' 元')
const hint = (t: number | null) => (t === null ? '缺记录' : clock(t))
const signed = (q: number | null) =>
  q === null ? '—' : (q > 0 ? '+' : q < 0 ? '−' : '') + (Math.abs(q) / 1000).toFixed(3) + ' 元 / 股'

function overview(t: PersonalTrial, side: Selection) {
  const s = t.summary[side],
    c = s.counts
  const n = s.reasons.paired
  const counts = box(
    'ch-summary',
    box('ch-head', title('看完之后'), el('strong', '', s.total + ' 份计划')),
    paragraph('只显示已记入的决定，草稿确认后才会更新。', 'pf-saved'),
    box(
      'ch-pair',
      strip('本人有记录', s.total - c.blank, s.total, 'one'),
      strip('同路可核对', n, s.total, 'two'),
    ),
    box(
      'ch-counts',
      line('未记录 / 不操作', [c.blank, c.skip].join(' / ')),
      line('自记委托', s.orders + ' 份'),
      line('结果待核 / 未成交', c.pending + ' / ' + c.unfilled),
      line('部分 / 全部成交', c.partial + ' / ' + c.complete),
    ),
    box(
      'ch-callout',
      line('同路中 · 自记有成交', s.reported + ' 份'),
      line('同路中 · 模拟有成交', s.paper + ' 份'),
      line('两边均有成交', s.pairs + ' 份'),
    ),
    paragraph(
      '同路核对时，决定须晚于本路起点，并在截止前记下。双路合看还要求本路最早就绪或与另一路同秒。',
      'ch-note',
    ),
    box(
      'ch-evidence',
      line('看到至决定 · 中位 / P95', s.times ? s.times[1] + ' / ' + s.times[2] + ' 秒' : '无配对'),
      line('截止时或之后才记下', s.late + ' 份'),
      line('已填交易费（' + s.fees[0] + ' 份）', asAmount(s.fees[1])),
      line('缺交易费', s.fees[2] + ' 份'),
    ),
    paragraph('时间只计同路。费用按所选方向的全部自记委托列出，结果未知也保留。'),
    details(
      '逐项看核对原因',
      ...reasons.filter(k => s.reasons[k]).map(k => line(why[k], s.reasons[k] + ' 份')),
      paragraph('每份只列第一个未满足的条件，另计是否补记。'),
    ),
  )
  return counts
}
function average(amount: number | null, quantity: number | null) {
  if (!quantity || !amount) return '—'
  return (priceDelta(amount, quantity, 0, 1) / 1000).toFixed(3)
}
function comparison(item: Personal, t: PersonalTrial, i: number, wait: number) {
  const r = t.rows[i]
  const { choice: c, viewed } = item
  const p = viewed.plan
  const personal = box(
    'pa-choice',
    box(
      'ch-head',
      title(p.id + ' · ' + p.day + ' · ' + (p.side === 'buy' ? '买入' : '卖出')),
      el('span', 'ch-badge', '第 ' + p.revision + ' 版'),
    ),
    box('pa-line', el('strong', '', state[r.state]), el('b', 'pa-match', why[r.reason])),
  )
  personal.dataset.matched = String(r.reason === 'paired')
  if (!c) {
    personal.append(paragraph('此行未填写。不能推断本人是否操作，模拟数据也不会代填。'))
    return personal
  }
  const route = c.route,
    proof = p[route],
    note = viewed[route]
  const paper = t.replay.rows[i].seen
  const cap =
    paper.via === 'both'
      ? '两路同时'
      : paper.via === 'phone'
        ? '手机'
        : paper.via === 'email'
          ? '邮件'
          : '无'
  const time = box(
    'ch-log',
    el('b', '', routeName[route] + ' · 自记参考'),
    line(
      '送达 / 获证',
      (proof.delivered === null && proof.known !== null ? '失败' : hint(proof.delivered)) +
        ' / ' +
        hint(proof.known),
    ),
    line('看到 / 记下', hint(note?.seen ?? null) + ' / ' + hint(note?.recorded ?? null)),
    line(
      '本路等 ' + wait + ' 分钟后',
      hint(proof.delivered === null ? null : proof.delivered + 60 * wait),
    ),
    line('三项取晚', r.ready === null ? '不可核对' : clock(r.ready)),
  )
  const action = box(
    'ch-log',
    el('b', '', r.late ? '本人决定 · 迟记' : '本人决定'),
    line('决定', clock(c.decision)),
    line('记下决定', clock(c.logged)),
    line('本版截止', clock(p.stop)),
    line('看到至决定', r.lag === null ? '未配对' : r.lag + ' 秒'),
  )
  personal.append(
    box('ch-pair', time, action),
    paragraph(
      (paper.start === null ? '模拟本次未能起算' : '模拟从' + cap + ' ' + clock(paper.start) + ' 起算') +
        '。只用本人参考的渠道核对，不能借用另一路时间。',
    ),
  )
  if (c.ordered !== null)
    personal.append(
      box(
        'pa-cost',
        line(
          '自记委托 / 成交（股）',
          c.ordered.toLocaleString('zh-CN') + ' / ' + (c.filled?.toLocaleString('zh-CN') ?? '待核'),
        ),
        line('自记成交额 / 交易费', asAmount(c.amount) + ' / ' + asAmount(c.fee)),
        line(
          '模拟成交',
          paper.filled == null ? '无成交记录' : paper.filled.toLocaleString('zh-CN') + ' 股',
        ),
        line(
          '均价（元）· 本人 / 模拟',
          average(c.amount, c.filled) + ' / ' + average(paper.notional, paper.filled),
        ),
        line('本人均价 − 模拟均价', signed(r.delta)),
      ),
      paragraph(
        r.delta === null
          ? '只比较同路可核、两边均有成交的均价。'
          : '按双方不含费均价相减，再取到千分之一元。正值表示本人价格较高，差额不代表盈亏。',
      ),
    )
  return personal
}

function exportView(entries: Personal[]) {
  const host = box('pa-export')
  const toggle = button('查看决定表文本', () => {
    const text = el('textarea', 'vc-csv')
    text.readOnly = true
    text.autocomplete = 'off'
    text.spellcheck = false
    text.rows = 6
    text.value = decisionCsv(entries)
    text.setAttribute('aria-label', '本人决定 CSV')
    const hide = button('收起文本', () => {
      host.replaceChildren(toggle)
      toggle.focus()
    })
    host.replaceChildren(
      paragraph('只含四表中的决定表，金额为分。请在本人设备上另存为 UTF-8 CSV，不要公开分享。'),
      text,
      box(
        'pa-actions',
        button('全选文本', () => {
          text.focus()
          text.select()
        }),
        hide,
      ),
    )
    text.focus()
  })
  host.append(toggle)
  return host
}

export function personalPanel(inputs: Personal[], example: boolean, readOnly: boolean) {
  const entries = inputs.slice()
  const views = entries.map(e => e.viewed)
  const root = box('pa-panel')
  const feedback = paragraph('', 'pa-feedback')
  feedback.setAttribute('role', 'status')
  const output = box('pa-bottom')
  const grid = reviewGrid<PersonalTrial>(
    views,
    0,
    (capital, mode) => compareActions(entries, capital, mode),
    overview,
    (i, t, mode, wait, update) => {
      const row = entries[i]
      const result = comparison(row, t, i, wait)
      const host = box('pa-body', result)
      const more = details('核对两路手记与两个模拟账本', caseCard(views, i, t.replay, mode, wait))
      let edit: HTMLButtonElement
      function restore() {
        host.replaceChildren(result, edit, more)
        edit.focus()
      }
      if (!readOnly) {
        edit = button(
          example ? '改一条虚构记录' : '填写或更改此条',
          () => {
            feedback.textContent = ''
            output.replaceChildren()
            const form = editor(
              row,
              (c, multiple) => {
                if (!form.isConnected || !host.contains(form)) return
                entries[i] = { ...row, choice: c }
                update()
                feedback.textContent =
                  (example ? '虚构示例 · ' : '仅在本页 · ') +
                  row.viewed.plan.id +
                  (multiple ? ' 已更新汇总，逐笔草稿已清除' : c ? ' 已更新' : ' 已改回未记录')
                root.querySelector<HTMLButtonElement>('.qr-pa-body > button')?.focus()
              },
              () => {
                if (!form.isConnected || !host.contains(form)) return
                restore()
                if (!example) output.append(exportView(entries))
              },
            )
            host.replaceChildren(form)
            form.querySelector('select')?.focus()
          },
          'ch-open',
        )
        host.append(edit)
      }
      host.append(more)
      feedback.textContent = ''
      output.replaceChildren()
      if (!example && !readOnly) output.append(exportView(entries))
      return host
    },
  )
  // A direction filter can leave the plan list empty, in which case the card callback does not run.
  grid.addEventListener(
    'change',
    event => {
      if (event.target instanceof HTMLSelectElement && event.target.closest('.qr-ch-options')) {
        feedback.textContent = ''
        output.replaceChildren()
      }
    },
    true,
  )
  root.append(feedback, grid, output)
  return root
}
