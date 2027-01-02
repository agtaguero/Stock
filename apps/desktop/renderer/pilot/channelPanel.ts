import { CohortIssue, decodePair, loadCohort, type Entry } from './cohortInput'
import { decodeViews, loadViews } from './channelNotes'
import { clockPanel, type SaveNotes } from './viewClockPanel'
import { decodeNotebook, openNotebook } from './viewClock'
import { readPanel } from './channelReadView'
import { amountsPanel } from './delayAmountsPanel'
import { personalPanel } from './personalPanel'
import { openPersonal, decodeActions } from './personalInput'
import decisions from '../../../../docs/evidence/p2/cohort-actions.csv?raw'
import views from '../../../../docs/evidence/p2/cohort-views.csv?raw'
import { capitals, type Principal, type Selection } from './cohortLedger'
import { channelPaths, changes, type Review, type Single, type Delay } from './channelPaths'
import { balances, daily, original, resultLabel, sides, summary } from './channelView'
import { box, button, choice, el, paragraph } from './quarterElements'
import dates from '../../../../tests/performance/fixtures/cohort-sessions.txt?raw'
import plans from '../../../../docs/evidence/p2/cohort-plans.csv?raw'
import prints from '../../../../docs/evidence/p2/cohort-prints.csv?raw'
import alternate from '../../../../tests/performance/fixtures/channel-plans.csv?raw'
import alternatePrints from '../../../../tests/performance/fixtures/channel-prints.csv?raw'

const sessions = new Set(dates.trim().split('\n'))
const waits = [1, 5, 15, 30] as const
type Kind = 'sample' | 'flip' | 'file' | 'read' | 'notes' | 'clock' | 'entry' | 'choose' | 'personal'

function sample(kind: 'sample' | 'flip') {
  const encode = (v: string) => new TextEncoder().encode(v)
  return kind === 'sample'
    ? decodePair(encode(plans), encode(prints), sessions)
    : decodePair(encode(alternate), encode(alternatePrints), sessions)
}

function calculator(entries: Entry[], kind: Kind) {
  const node = box('ch-calculator')
  const cards = box('ch-cards')
  const result = box('ch-result')
  const detail = box('ch-detail')
  const stage = box('ch-stage', box('ch-left', result, cards), detail)
  let capital: Principal = 200_000
  let source: Single = kind === 'flip' ? 'email' : 'phone'
  let wait: Delay = 1
  let side: Selection = 'all'
  let current = 0
  let review: Review | undefined
  const options = box(
    'ch-options',
    choice<Single>(
      '原渠道',
      ['phone', 'email'],
      source,
      v => original[v],
      v => {
        source = v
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
      '送达后等待',
      waits,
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
  const pager = box('ch-pager')
  const grid = box('ch-grid')
  const prev = button('上一个', () => select(currentPosition() - 1), 'ch-prev')
  const next = button('下一个', () => select(currentPosition() + 1), 'ch-next')
  const counter = el('span', 'sub')
  counter.setAttribute('role', 'status')
  const inspect = button(
    '看明细',
    () => {
      detail.focus({ preventScroll: true })
      detail.scrollIntoView({ block: 'start' })
    },
    'ch-inspect',
  )
  detail.tabIndex = -1
  detail.setAttribute('role', 'group')
  const back = button(
    '返回已选计划',
    () => {
      const active = grid.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')
      active?.focus({ preventScroll: true })
      active?.scrollIntoView({ block: 'center' })
    },
    'ch-back',
  )
  pager.append(prev, counter, next, inspect)
  const nav = box('ch-nav', grid, pager)
  let list: number[] = []
  function currentPosition() {
    return list.indexOf(current)
  }
  function select(pos: number, focus = false) {
    if (!review || pos < 0 || pos >= list.length) return
    current = list[pos]
    Array.from(grid.children).forEach((item, i) => {
      item.setAttribute('aria-pressed', String(pos === i))
      if (item instanceof HTMLButtonElement) {
        item.hidden = Math.floor(pos / 20) !== Math.floor(i / 20)
        item.tabIndex = pos === i ? 0 : -1
      }
    })
    if (focus) (grid.children[pos] as HTMLButtonElement).focus()
    prev.disabled = pos === 0
    next.disabled = pos === list.length - 1
    counter.textContent = entries[current].id + ' · ' + (pos + 1) + ' / ' + list.length
    detail.setAttribute('aria-label', entries[current].id + ' 的四种结果')
    detail.replaceChildren(daily(review[wait], current, entries[current], capital, source), back)
  }
  function draw() {
    if (!review) return
    const trial = review[wait]
    result.replaceChildren(summary(trial, source, side))
    detail.replaceChildren()
    cards.replaceChildren()
    grid.replaceChildren()
    list = entries.flatMap((p, i) => (side === 'all' || p.side === side ? [i] : []))
    if (!list.length) return
    for (const [n, i] of list.entries()) {
      const p = entries[i]
      const cells = trial.rows[i]
      const change = changes(cells)
      const label = resultLabel(cells)
      const point = button('', () => select(n), 'ch-point')
      point.dataset.kind = change.gained
        ? 'gain'
        : change.lost
          ? 'loss'
          : change.depends
            ? 'mixed'
            : 'same'
      point.append(el('span', '', p.id), el('span', '', label))
      point.setAttribute(
        'aria-label',
        [p.id, p.day, p.side === 'buy' ? '买入' : '卖出', label, change.depends ? '受期初影响' : '']
          .join(' ')
          .trim(),
      )
      point.addEventListener('keydown', e => {
        const keys: Record<string, number> = {
          ArrowRight: n + 1,
          ArrowLeft: n - 1,
          Home: 0,
          End: list.length - 1,
        }
        if (Object.hasOwn(keys, e.key) && !e.altKey && !e.metaKey && !e.ctrlKey) {
          e.preventDefault()
          select(keys[e.key], true)
        }
      })
      grid.append(point)
    }
    cards.append(nav, balances(trial, source))
    if (!list.includes(current)) current = list[0]
    select(currentPosition())
  }
  function refresh() {
    result.replaceChildren()
    detail.replaceChildren()
    cards.replaceChildren()
    review = undefined
    try {
      review = channelPaths(entries, capital, source)
    } catch {
      result.replaceChildren(paragraph('金额或持仓超过本页复核范围。请检查两份文件或调低虚拟本金。'))
      return
    }
    draw()
  }
  const content = box('ch-work', options, stage)
  const channels = button('比较两路提醒', () => switchMode(false), 'dg-mode')
  const amounts = button('拆开估值差', () => switchMode(true), 'dg-mode')
  const menu = box('ch-menu', channels, amounts)
  menu.setAttribute('role', 'group')
  menu.setAttribute('aria-label', '比较内容')
  function switchMode(money: boolean) {
    if (amounts.getAttribute('aria-pressed') === String(money)) return
    channels.setAttribute('aria-pressed', String(!money))
    amounts.setAttribute('aria-pressed', String(money))
    if (money) {
      content.replaceChildren(amountsPanel(entries, capital))
    } else {
      content.replaceChildren(options, stage)
    }
  }
  node.append(menu, content)
  switchMode(false)
  refresh()
  return node
}

export function mountChannelPaths(host: HTMLElement, readOnly = false, save?: SaveNotes) {
  const root = box('channel')
  const menu = box('ch-menu')
  const note = box('ch-intro')
  const stage = box('ch-live')
  const files = box('ch-files')
  const message = el('p', 'ch-message')
  message.setAttribute('role', 'status')
  const modes = new Map<Kind, HTMLButtonElement>()
  let epoch = 0
  function reset() {
    epoch++
    message.textContent = ''
    stage.replaceChildren()
  }
  function filePanel(kind: 'file' | 'notes' | 'entry' | 'personal' = 'file') {
    const withViews = kind === 'notes',
      entry = kind === 'entry',
      own = kind === 'personal'
    const input = el('input')
    input.type = 'file'
    input.accept = '.csv'
    input.hidden = true
    input.multiple = true
    input.setAttribute(
      'aria-label',
      own
        ? '选择本机决定与配套表'
        : entry
          ? '选择手记或配套文件'
          : withViews
            ? '选择计划、逐笔和查看手记'
            : '选择匿名计划和逐笔表',
    )
    const clear = button(
      '清除本页',
      () => {
        reset()
        input.value = ''
        message.textContent = '已清除。'
      },
      'ch-clear',
    )
    const choose = button(
      own ? '选择三或四份 CSV' : entry ? '选择本人表格' : withViews ? '选择三份 CSV' : '选择两份 CSV',
      () => input.click(),
      'ch-open',
    )
    input.addEventListener('change', async () => {
      if (own && (!input.isConnected || !files.contains(input))) return
      reset()
      const token = epoch
      const incoming = Array.from(input.files ?? [])
      input.value = ''
      message.textContent = '正在核对…'
      try {
        if (own) {
          const data = await openPersonal(incoming, sessions)
          if (token !== epoch) return
          stage.replaceChildren(personalPanel(data, false, readOnly))
          message.textContent =
            '本人自记 · ' +
            data.length +
            ' 份计划 · 未验真。换页或关窗清除，可在本页末尾查看决定表文本。'
          return
        }
        if (entry) {
          const book = await openNotebook(incoming, sessions)
          if (token !== epoch) return
          stage.replaceChildren(clockPanel(book, false, save))
          message.textContent = '仅保留在本页。换表或离开前，请自行保存需要的手记。'
          return
        }
        if (withViews) {
          const items = await loadViews(incoming, sessions)
          if (token !== epoch) return
          stage.replaceChildren(readPanel(items, false))
          message.textContent =
            '本机复盘 · ' + items.length + ' 份计划 · 送达及查看时间由本人填写，未经独立验证'
          return
        }
        const entries = await loadCohort(incoming, sessions)
        if (token !== epoch) return
        stage.replaceChildren(calculator(entries, 'file'))
        message.textContent = '本机复盘 · ' + entries.length + ' 份计划 · 输入及送达证明未经独立验证'
      } catch (e) {
        if (token === epoch)
          message.textContent = e instanceof CohortIssue ? e.message : '读取失败。请核对文件。'
      }
    })
    files.append(choose, clear, input)
  }
  function switchTo(kind: Kind) {
    if ((kind === 'file' || kind === 'notes' || kind === 'entry' || kind === 'personal') && readOnly)
      return
    reset()
    files.replaceChildren()
    for (const [id, tab] of modes)
      tab.setAttribute(
        'aria-pressed',
        String(
          id ===
            (kind === 'personal'
              ? 'choose'
              : kind === 'notes'
                ? 'read'
                : kind === 'entry'
                  ? 'clock'
                  : kind),
        ),
      )
    if (kind === 'choose') {
      note.replaceChildren(
        paragraph(
          '虚构演练 · 比较看到提醒后的决定与模拟成交。P002 在起点同秒，P009 在截止时才补记查看。可改一条虚构记录，试填同一委托的多次成交。不会代填本人结果。',
        ),
      )
      if (!readOnly) files.append(button('用本人记录', () => switchTo('personal'), 'ch-open'))
      stage.append(
        personalPanel(
          decodeActions(
            [plans, prints, views, decisions].map(v => new TextEncoder().encode(v)),
            sessions,
          ),
          true,
          readOnly,
        ),
      )
      return
    }
    if (kind === 'personal') {
      note.replaceChildren(
        paragraph(
          '选 B-LAG 的计划、逐笔、查看手记三份匿名 CSV，新建空白决定表。已有决定表就一次选四份。自记已有委托时可逐笔填写成交，只保留汇总。每份限 256 KiB。请只用本人有权核对的资料，勿填账户、联系方式或备注。',
        ),
      )
      filePanel('personal')
      files.append(button('回到虚构决定', () => switchTo('choose')))
      return
    }
    if (kind === 'clock') {
      note.replaceChildren(
        paragraph('先试 P009 邮件。把记下改为 093023，再用这份手记复盘。只改本页的示例副本。'),
      )
      if (!readOnly) files.append(button('填写本人手记', () => switchTo('entry'), 'ch-open'))
      const book = decodeNotebook(
        [plans, prints, views].map(s => new TextEncoder().encode(s)),
        sessions,
      )
      stage.append(clockPanel(book, true, save))
      return
    }
    if (kind === 'entry') {
      note.replaceChildren(
        paragraph(
          '手机上选一张匿名手记，或选计划和逐笔两张表起步。复盘旧记录可一次选三张。只使用本人的 B-LAG 模板，勿填姓名、账户或收件地址。换页即清除。',
        ),
      )
      filePanel('entry')
      files.append(button('回到填写示例', () => switchTo('clock')))
      return
    }
    if (kind === 'read' || kind === 'notes') {
      if (kind === 'notes') {
        note.replaceChildren(
          paragraph(
            '一次选择 B-LAG 计划、逐笔和查看手记三份匿名 CSV。限本人有权处理的资料。只填从 09:30 起的整秒。各路看到和记下须成对填写，缺项都留空。不要填标的、联系方式或身份。切换即清除。',
          ),
        )
        filePanel('notes')
        files.append(button('回到虚构手记', () => switchTo('read')))
      } else {
        note.replaceChildren(
          paragraph(
            '虚构手记 · P009 邮件很早就看到了，为什么还会错过？再切到 P012 核对可卖股数。查看时间由本人填写，手记不能代替送达凭证。',
          ),
        )
        if (!readOnly) files.append(button('用本机手记', () => switchTo('notes')))
        const bytes = [plans, prints, views].map(v => new TextEncoder().encode(v))
        stage.append(readPanel(decodeViews(bytes, sessions), true))
      }
      return
    }
    if (kind === 'file') {
      note.replaceChildren(
        paragraph(
          '仅用本人有权核对的两份匿名表格，沿用 B-LAG 计划和逐笔模板。单份不超过 256 KiB。请勿填真实标的、账户、联系方式或备注。切换或关闭即清除。',
        ),
      )
      filePanel()
      return
    }
    note.replaceChildren(
      paragraph(
        kind === 'sample'
          ? '虚构样例 · 比较提醒时看 P004 的持股。拆开估值差后，选 P018 看未成交日。'
          : '独立三日样例 · 看 P102 和 P103。多一次、少一次，会在合计中抵消。',
      ),
    )
    const entries = sample(kind)
    stage.append(calculator(entries, kind))
  }
  for (const [id, text] of [
    ['sample', '20 份计划'],
    ['flip', '三天反例'],
    ['file', '本机表格'],
    ['read', '何时看到'],
    ['clock', '按时刻填手记'],
    ['choose', '看后决定'],
  ] as const) {
    if (id === 'file' && readOnly) continue
    const item = button(text, () => switchTo(id), 'ch-tab')
    modes.set(id, item)
    menu.append(item)
  }
  root.append(
    menu,
    note,
    files,
    message,
    stage,
    paragraph(
      '同一计划分别核对手机与邮件。每路等到送达后的等待期结束且已经获证，先符合的一路用于双路试算。计入部分成交，未证实仍在分母内。仅供复盘，不会发送消息或委托。',
      'ch-foot',
    ),
  )
  host.replaceChildren(root)
  switchTo('sample')
  return () => {
    reset()
    host.replaceChildren()
  }
}
