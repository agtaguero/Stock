import type { Viewed } from './channelNotes'
import { compareViews, type ReadTrial, type Qualifier } from './channelRead'
import { capitals, modes, type Principal, type Selection, type Mode } from './cohortLedger'
import type { Delay, Single } from './channelPaths'
import { sides, clock, strip, line, outcome, balanceComparison } from './channelView'
import { box, button, choice, details, el, paragraph, title } from './quarterElements'

type Summary = ReadTrial['summary']['all']
const labels = { both: '两路合看', phone: '仅手机', email: '仅邮件' }
const routes = { phone: '手机', email: '邮件' }
const limits: Record<Qualifier, string> = {
  ready: '同路条件已齐',
  no_source_order: '原队未委托',
  missing: '缺查看手记',
  late: '手记已过期',
  failed: '投递失败',
  unconfirmed: '送达未证实',
  expired: '等待后失效',
}
function figures(d: Summary['phone']['seen']) {
  return d ? d[0] + ' 份 · ' + d[1] + ' / ' + d[2] + ' 秒' : '无配对记录'
}
function routeSummary(label: string, g: Summary['phone']) {
  return box(
    'ch-evidence',
    el('b', '', label + ' · ' + g.matched + ' 份同路齐全'),
    line('原队有效委托', g.source + ' 份'),
    line('有送达证据 / 失败 / 未证实', [g.proofs, g.failed, g.unknown].join(' / ')),
    line('有手记 / 记下太晚', [g.recorded, g.late].join(' / ')),
    line('有证无手记 / 有手记无证', [g.proofOnly, g.orphan].join(' / ')),
    line('生效到送达', figures(g.arrival)),
    line('送达到获证', figures(g.evidence)),
    line('送达到看到', figures(g.seen)),
    line('看到后记下', figures(g.extra)),
  )
}
function summary(t: ReadTrial, side: Selection) {
  const g = t.summary[side]
  const result = box('ch-summary')
  const text = box(
    'ch-head',
    title('有模拟成交的计划'),
    el('strong', '', '新增 ' + g.gained + ' · 减少 ' + g.lost),
  )
  text.setAttribute('aria-live', 'polite')
  if (!g.total) return paragraph('这个方向没有计划。切回全部计划查看。')
  result.append(
    text,
    box('ch-pair', strip('按送达', g.base, g.total, 'one'), strip('还要看到', g.seen, g.total, 'two')),
    paragraph('手记与送达均符合的有 ' + g.starts + ' 份，其中 ' + g.later + ' 份起点推迟。', 'ch-note'),
    paragraph('已满足送达和等待条件时，' + g.missing + ' 份缺手记，' + g.late + ' 份记下太晚。'),
    paragraph('原队未委托 ' + (g.total - g.phone.source) + ' 份。部分成交计为一份。'),
    details(
      '分别核对手机与邮件',
      paragraph('每路单独统计，含未选渠道。只数原队已委托、截止前已知的记录。另列晚记。'),
      paragraph('秒差显示样本数、中位数 / P95。排序后向上取整到对应项。缺记录不填 0。'),
      routeSummary('手机', g.phone),
      routeSummary('邮件', g.email),
      paragraph('查看及记录的秒差只用同一路两项均齐的计划。没有手记也可能看过。'),
    ),
    balanceComparison(t, '按送达', '还要看到'),
  )
  return result
}

function routeCard(item: Viewed, route: Single, mode: Mode, wait: Delay, emitted: boolean) {
  const note = item[route]
  const { known, delivered } = item.plan[route]
  const stop = item.plan.stop
  const until = delivered === null ? null : delivered + wait * 60
  const reason = !emitted
    ? '原队未委托'
    : mode !== 'both' && route !== mode
      ? '未选此路'
      : known === null
        ? '送达未证实'
        : known >= stop
          ? '截止后才获知'
          : delivered === null
            ? '投递失败'
            : until !== null && until >= stop
              ? '等待后失效'
              : !note
                ? '缺查看手记'
                : note.seen >= stop
                  ? '已过期才看到'
                  : note.recorded >= stop
                    ? '记下时已过期'
                    : clock(Math.max(known, until!, note.recorded)) + ' 可起算'
  const card = box(
    'ch-log',
    el('b', '', routes[route]),
    line('送达', clock(delivered)),
    line(delivered === null && known !== null ? '失败确认' : '获证', clock(known)),
    line('等满 ' + wait + ' 分钟', clock(until)),
    line('本人看到', clock(note?.seen ?? null)),
    line('手工记下', clock(note?.recorded ?? null)),
    el('strong', '', reason),
  )
  card.dataset.valid = String(reason.endsWith('可起算'))
  return card
}
export function caseCard(items: Viewed[], i: number, t: ReadTrial, mode: Mode, wait: Delay) {
  const item = items[i],
    p = item.plan
  const row = t.rows[i],
    yesterday = t.rows[i - 1]
  const until = { expiry: '到期', cancel: '撤销', revision: '更正' }[p.end]
  const renderMode = row.reason === 'ready' ? undefined : limits[row.reason]
  const section = box(
    'ch-case',
    box(
      'ch-head',
      title(p.id + ' · 第 ' + p.revision + ' 版'),
      el('strong', '', p.day + ' · ' + (p.side === 'buy' ? '买入' : '卖出')),
    ),
    paragraph(
      (row.reason === 'no_source_order' ? '原队未委托' : '09:30:00 生效') +
        ' · ' +
        clock(p.stop) +
        ' ' +
        until +
        '，同秒按失效处理。',
    ),
    box(
      'ch-pair',
      routeCard(item, 'phone', mode, wait, row.reason !== 'no_source_order'),
      routeCard(item, 'email', mode, wait, row.reason !== 'no_source_order'),
    ),
    paragraph('两路分别等满、获证并记下，取所选渠道中最早符合的一路。', 'ch-note'),
    box('ch-pair', outcome(row.base, '按送达', true), outcome(row.seen, '还要看到', true, renderMode)),
    paragraph(
      '期初可卖 ' +
        (yesterday?.base.held ?? 0) +
        ' / ' +
        (yesterday?.seen.held ?? 0) +
        ' 股。两本账分别结转，差异也可能来自先前持仓。',
      'ch-note',
    ),
  )
  return section
}
export function readPanel(items: Viewed[], example: boolean) {
  return reviewGrid<ReadTrial>(
    items,
    example ? 8 : 0,
    (capital, mode) => compareViews(items, capital, mode),
    summary,
    (i, t, mode, wait) => caseCard(items, i, t, mode, wait),
  )
}

export function reviewGrid<T>(
  items: Viewed[],
  initial: number,
  calculate: (capital: Principal, mode: Mode) => Record<Delay, T>,
  overview: (trial: T, side: Selection) => HTMLElement,
  card: (i: number, trial: T, mode: Mode, wait: Delay, refresh: () => void) => HTMLElement,
) {
  const root = box('ch-calculator')
  const left = box('ch-left'),
    detail = box('ch-detail')
  const info = box('ch-reading')
  let capital: Principal = 200000
  let mode: Mode = 'both'
  let wait: Delay = 1
  let side: Selection = 'all'
  let i = initial
  let trials: Record<Delay, T> | undefined
  const options = box(
    'ch-options',
    choice<Mode>(
      '查看渠道',
      modes,
      mode,
      v => labels[v],
      v => {
        mode = v
        refresh()
      },
    ),
    choice<Principal>(
      '虚拟本金',
      capitals,
      capital,
      v => v / 10000 + ' 万元',
      v => {
        capital = v
        refresh()
      },
    ),
    choice<Delay>(
      '送达后至少等',
      [1, 5, 15, 30],
      wait,
      v => v + ' 分钟',
      v => {
        wait = v
        draw()
      },
    ),
    choice<Selection>(
      '计划方向',
      ['all', 'buy', 'sell'],
      side,
      v => sides[v],
      v => {
        side = v
        draw()
      },
    ),
  )
  function draw() {
    const t = trials?.[wait]
    if (!t) return
    left.replaceChildren(overview(t, side))
    detail.replaceChildren()
    const list = items.flatMap(({ plan }, n) => (side === 'all' || side === plan.side ? [n] : []))
    if (!list.length) return
    if (!list.includes(i)) i = list[0]
    const select = choice<number>(
      '逐份核对',
      list,
      i,
      n => {
        const v = items[n].plan
        return v.id + ' · ' + v.day.slice(5) + ' ' + (v.side === 'buy' ? '买' : '卖')
      },
      selectItem,
    )
    const previous = button('上一份', () => selectItem(list[list.indexOf(i) - 1]))
    const next = button('下一份', () => selectItem(list[list.indexOf(i) + 1]))
    const nav = box('ch-pick', previous, select, next)
    function selectItem(n: number) {
      if (!list.includes(n)) return
      i = n
      select.querySelector('select')!.value = String(n)
      previous.disabled = n === list[0]
      next.disabled = n === list.at(-1)
      if (t) info.replaceChildren(card(i, t, mode, wait, refresh))
    }
    detail.append(nav, info)
    selectItem(i)
  }
  function refresh() {
    trials = undefined
    left.replaceChildren()
    detail.replaceChildren()
    try {
      trials = calculate(capital, mode)
      draw()
    } catch {
      left.append(paragraph('请检查输入表格或调低虚拟本金，金额或持仓可能超出复核范围。'))
    }
  }
  root.append(options, box('ch-stage', left, detail))
  refresh()
  return root
}
