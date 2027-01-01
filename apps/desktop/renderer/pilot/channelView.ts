import type { Entry, Proof } from './cohortInput'
import type { Trace, Selection } from './cohortLedger'
import { changes, filled, type Cells, type Trial, type Single } from './channelPaths'
import { box, el, paragraph, title, details, yen, status } from './quarterElements'

export const original = { phone: '仅手机', email: '仅邮件' }
export const sides = { all: '全部计划', buy: '只看买入', sell: '只看卖出' }
const via = { phone: '手机', email: '邮件', both: '同时', team: '原队' }
const diff = (n: number) => (n > 0 ? '+' + n : n < 0 ? '−' + Math.abs(n) : '0')
const volume = (n: number | null) => (n === null ? '—' : n.toLocaleString('zh-CN'))
export function clock(seconds: number | null) {
  if (seconds === null) return '—'
  const t = seconds + 34200
  return [Math.floor(t / 3600), Math.floor((t % 3600) / 60), t % 60]
    .map(n => String(n).padStart(2, '0'))
    .join(':')
}
function proof(p: Proof) {
  if (p.known === null) return '送达未证实'
  if (p.delivered === null) return clock(p.known) + ' 确认失败'
  return clock(p.delivered) + ' 收到 · ' + clock(p.known) + ' 获证'
}
function hit(row: Trace) {
  return filled(row) ? volume(row.filled) + ' 股' : status[row.status]
}
export function resultLabel(cells: Cells) {
  const [a, , , d] = cells
  const delta = changes(cells)
  if (delta.gained) return '新增'
  if (delta.lost) return '减少'
  if (!filled(a)) return '都未成'
  if (a.filled !== d.filled) return '量不同'
  if (a.notional !== d.notional) return '额不同'
  return '都有成交'
}
export function strip(label: string, n: number, base: number, mode: string) {
  const card = box('ch-strip', el('span', 'sub', label), el('b', '', n + ' / ' + base))
  const line = box('ch-line')
  line.setAttribute('aria-hidden', 'true')
  const meter = el('meter')
  meter.min = 0
  meter.max = Math.max(1, base)
  meter.value = n
  line.append(meter)
  card.dataset.kind = mode
  card.append(line)
  return card
}
function equation(first: string, second: string, values: number[]) {
  return box(
    'ch-equation',
    el('span', '', first),
    el('b', '', diff(values[0])),
    el('span', '', second),
    el('b', '', diff(values[1])),
  )
}
export function summary(trial: Trial, source: Single, selection: Selection) {
  const g = trial.groups[selection]
  const [a, b, c, d] = g.counts
  const result = box('ch-summary')
  result.setAttribute('aria-live', 'polite')
  result.setAttribute('aria-atomic', 'true')
  if (!g.plans) {
    result.append(paragraph('这个方向没有计划。切回全部计划查看。'))
    return result
  }
  const headline = box(
    'ch-head',
    title('有模拟成交的计划'),
    el('strong', '', '净变化 ' + diff(d - a) + ' 份'),
  )
  result.append(
    headline,
    box(
      'ch-pair',
      strip('全程' + original[source], a, g.plans, 'one'),
      strip('全程两路', d, g.plans, 'two'),
    ),
    paragraph(
      '新增 ' + g.gained + ' 份 · 减少 ' + g.lost + ' 份 · 取决于期初余额 ' + g.depends + ' 份',
      'ch-note',
    ),
  )
  const info = details(
    '换个顺序，差额如何拆开？',
    paragraph('只看是否有成交。部分和全部都计 1 份。原队未委托的 ' + g.noOrder + ' 份也在分母内。'),
    box(
      'ch-counts',
      paragraph('一直单路 ' + a + ' 份，逐日只把当天换成两路 ' + b + ' 份。'),
      paragraph('一直两路 ' + d + ' 份，逐日只把当天换成单路 ' + c + ' 份。'),
    ),
    equation('先换今天', '再换余额', g.todayFirst),
    equation('先换余额', '再换今天', g.historyFirst),
    paragraph(
      '两种拆法均合计 ' +
        diff(d - a) +
        ' 份。若同一天加一路的效果随开盘现金或持股变化，记为取决于期初余额。它可能也是新增或减少，不单独加总。',
    ),
  )
  result.append(info)
  return result
}
export function line(text: string, value: string) {
  return box('ch-kv', el('span', 'sub', text), el('span', '', value))
}
export function outcome(row: Trace, label: string, kept: boolean, reason?: string) {
  const card = box('ch-outcome', el('span', 'sub', label), el('strong', '', reason ?? hit(row)))
  card.dataset.kept = String(kept)
  card.append(
    paragraph(
      row.start === null
        ? '无起点'
        : (row.via ? via[row.via] + ' ' : '') +
            clock(row.start) +
            (row.status === 'expired' ? ' 已失效' : ' 起算'),
    ),
  )
  if (row.ordered !== null) {
    card.append(paragraph('申请 ' + volume(row.ordered) + ' 股 · 撤余 ' + volume(row.cancelled) + ' 股'))
  }
  const amounts = details(
    '核对账目',
    line('委托状态', reason ?? status[row.status]),
    line('成交额', yen(row.notional)),
    line('费用', yen(row.fees)),
    line('收盘现金', yen(row.cash)),
    line('收盘持股', volume(row.held) + ' 股'),
    paragraph(kept ? '这组余额进入下一天。' : '当天单独试算，到此结束。'),
  )
  card.append(amounts)
  return card
}
function opening(label: string, previous: Trace | undefined, principal: number, cards: HTMLElement[]) {
  return box(
    'ch-wallet',
    box(
      'ch-wallet-head',
      el('b', '', label),
      el(
        'span',
        'sub',
        yen(previous?.cash ?? principal * 100) + ' 元 · 可卖 ' + volume(previous?.held ?? 0) + ' 股',
      ),
    ),
    box('ch-pair', ...cards),
  )
}
export function daily(trial: Trial, i: number, plan: Entry, capital: number, source: Single) {
  const [a, b, c, d] = trial.rows[i]
  const delta = changes(trial.rows[i])
  const before = trial.rows[i - 1]
  const body = box('ch-case')
  const only = original[source]
  const lead = box(
    'ch-head',
    title(plan.id + ' · ' + plan.day + ' · ' + (plan.side === 'buy' ? '买入' : '卖出')),
    el('b', 'ch-badge', resultLabel(trial.rows[i])),
  )
  const ready = details(
    '第 ' +
      plan.revision +
      ' 版 · ' +
      clock(plan.stop) +
      { expiry: ' 到期', cancel: ' 撤单', revision: ' 更正' }[plan.end] +
      ' · 查送达',
    line('手机', proof(plan.phone)),
    line('邮件', proof(plan.email)),
    paragraph(
      '北京时间。每路分别确认送达并等满所选时间。两路中先满足这两个条件的生效。到截止时才满足条件也算迟到。',
    ),
  )
  body.append(lead, ready)
  const sentence =
    a.status === 'no_source_order'
      ? '原队未委托。两路时刻均不触发本日试算。'
      : delta.depends
        ? '换一组开盘余额，当天多用一路提醒对成交的影响也会改变。'
        : delta.lost
          ? '双路当天少了一次成交。先看前几天留下的可卖量和现金。'
          : delta.gained
            ? '双路当天多了一次成交。看下方两组余额，核对是提醒还是之前的交易改变了结果。'
            : filled(a) && a.filled !== d.filled
              ? '两边都有成交，但成交股数不同。比较两路起点和未成交的余量。'
              : filled(a) && a.notional !== d.notional
                ? '两边都有成交，但成交额不同。金额与费用可在账目中核对。'
                : '这一天有没有成交，单路与双路的结果相同。'
  body.append(
    paragraph(sentence, 'ch-callout'),
    opening('沿用' + only + '的余额', before?.[0], capital, [
      outcome(a, '今天' + only, true),
      outcome(b, '今天两路', false),
    ]),
    opening('沿用两路的余额', before?.[3], capital, [
      outcome(c, '今天' + only, false),
      outcome(d, '今天两路', true),
    ]),
    paragraph(
      '实线框是连续账本，虚线框只替换当天渠道。上、下两行分别从相同余额出发。金额按元，交易费已扣。',
    ),
  )
  return body
}
export function balances(trial: Trial, source: Single) {
  return balanceComparison(trial, original[source], '两路')
}
export function balanceComparison(
  trial: { final: readonly (number | null)[]; fees: readonly number[] },
  first: string,
  second: string,
) {
  const [left, right] = trial.final
  const gap =
    left === null || right === null ? '有缺价，差额待核' : '差额 ' + yen(right - left, true) + ' 元'
  const item = (name: string, v: number | null, fees: number) =>
    box(
      'ch-final',
      el('span', 'sub', name),
      el('strong', '', v === null ? '缺收盘价' : yen(v)),
      paragraph('已扣费用 ' + yen(fees)),
    )
  return details(
    '两本连续账的期末估值 · ' + gap,
    box('ch-pair', item(first, left, trial.fees[0]), item(second, right, trial.fees[1])),
    paragraph(
      '两边均按全程买卖结算，含未平仓部分，单位元。按方向查看不会单独重跑。估值不能当作本人收益或消息的经济价值。',
    ),
  )
}
