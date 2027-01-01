// A deterministic read-only view. Nothing survives removal of the panel.
// Local tables never leave this document or enter a blind-sample ledger.
import { box, button, choice, el, details, paragraph } from './quarterElements'
import { yearExample } from './yearExample'
import { yearGapsPanel } from './yearGapsPanel'
import { BarFileError, price4 } from '../quotes/barFile'
import { dailyProofLimit, dailyProofHeader } from '../quotes/dailyRows'
import {
  inspectYear,
  nearest,
  rates,
  reasons,
  type YearReview,
  type YearRow,
  type YearStats,
} from './yearReview'

const stages = ['2025 上半年 · 规则检查', '2025 下半年 · 开发复核', '2026 全年 · 历史复核']
const names = ['B1 · 当日较强', 'B2 · 当日较弱']
const status: Record<string, string> = {
  failed: '假设失败',
  weak: '证据不足',
  met: '仅该次条件满足',
  short: '样本不足',
  reference: '仅作参考',
}
const slots = ['候选一', '候选二', '候选三', '事先指定的对照']
const modes = ['全部窗口', '只看缺口', '只看可比']
function fixed(value: bigint, dp: number, showSign = true) {
  const sign = value < 0n ? '−' : value > 0n && showSign ? '+' : ''
  const digits = String(value < 0n ? -value : value).padStart(dp + 1, '0')
  return sign + digits.slice(0, -dp) + '.' + digits.slice(-dp)
}
export function meanBP(sum: string | bigint, n: number, dp = 2, showSign = true) {
  if (!n) return '—'
  const rounded = nearest(BigInt(sum) * 10n ** BigInt(dp), 10000n * BigInt(n))
  if (!rounded && BigInt(sum) !== 0n) return BigInt(sum) < 0n ? '负微差' : '正微差'
  return fixed(rounded, dp, showSign)
}
const amount = (label: string, value: string) =>
  box('yr-field', el('span', 'yr-muted', label), el('b', '', value))
const h = (value: string) => el('h4', 'yr-title', value)
const note = (text: string) => paragraph(text, 'yr-note')
const block = (label: string, ...items: HTMLElement[]) => {
  const node = el('section', 'yr-sub')
  node.setAttribute('aria-label', label)
  node.append(...items)
  return node
}

function verdict(stats: YearStats, i: number) {
  const check = stats.checks[i],
    line = stats.lines[i],
    n = stats.valid
  const p = nearest(BigInt(check.tail) * 1000000n, BigInt(check.space))
  const paired = n - check.ties
  const test = paired ? (p === 0n ? '<0.0001%' : fixed(p, 4, false) + '%') : '—'
  const value = meanBP(check.edge, n)
  const title = box('yr-between', h(names[i]), el('span', 'yr-pill', status[check.status]))
  const main = box('yr-lead', el('b', '', value), el('span', 'yr-muted', '平均净差 · 基点'))
  const pair = box(
    'yr-fields',
    amount('扣费前', meanBP(line.gross, n)),
    amount('扣费后', meanBP(line.net, n)),
    amount('配对领先', paired ? check.wins + ' / ' + paired : '—'),
    amount('单侧 p 值', test),
  )
  return block(names[i], title, main, pair)
}
function costs(stats: YearStats) {
  const report = box('yr-costs')
  const header = box('yr-numbers')
  for (const title of ['口径', '不扣费', '扣 25', '扣 50', '最大回落']) header.append(el('b', '', title))
  report.append(header)
  stats.lines.forEach((l, i) => {
    const row = box('yr-numbers')
    const cells = [
      rates[i],
      meanBP(l.gross, stats.valid),
      meanBP(l.net, stats.valid),
      meanBP(l.stress, stats.valid),
      stats.valid ? meanBP(l.fall, 1, 2, false) : '—',
    ]
    cells.forEach((v, j) => {
      const label = ['口径', '不扣费', '扣 25', '扣 50', '最大回落'][j]
      const cell = el('span', '', v)
      cell.setAttribute('data-title', label)
      row.append(cell)
    })
    report.append(row)
  })
  return details(
    '费用、等权与最大回落',
    report,
    note(
      '单位为基点。每窗口开盘至次日收盘，固定往返成本。四种口径扣费相同，净差不变。静置资金变化按零计。最大回落按扣 25 后逐窗累加、从前高计算。缺口不补零，不按账户复利解释。',
    ),
  )
}
function detail(review: YearReview, row: YearRow) {
  const [s, a, z] = row.days
  const label = row.issue ? reasons[row.issue] : '四表可比'
  const head = box('yr-between', h(s + ' · 信号日'), el('span', 'yr-pill', label))
  const proof = block('当组核对', head, note('观察起点 ' + a + ' 开盘，终点 ' + z + ' 收盘。'))
  proof.append(
    box(
      'yr-selection',
      amount('B1 · 较强', row.picks?.[0] ?? '—'),
      amount('B2 · 较弱', row.picks?.[1] ?? '—'),
      amount('对照', review.report.names[3]),
    ),
  )
  if (row.gross) {
    proof.append(
      box(
        'yr-selection',
        ...[0, 1, 3].map(i =>
          amount(rates[i] + ' 净变化', meanBP(BigInt(row.gross![i]) - 250000n, 1, 4)),
        ),
      ),
    )
    proof.append(note('单位为基点，扣除固定的 25 基点成本。每条仅表示价格变化，不证明可以成交。'))
  } else
    proof.append(
      note(
        row.picks
          ? '信号日首选保留。因为' + label + '，不计算该组变化，也不换一只补算。'
          : '信号依据不全，未选出候选。两版都保留该组缺口。',
      ),
    )
  const marks = box('yr-quotes')
  for (const { symbol, entries } of review.tables) {
    const item = box('yr-quote', el('b', '', symbol))
    const signal = entries.get(s)
    const rate =
      signal?.pre && !signal.halted
        ? fixed(nearest(BigInt(signal.last - signal.pre) * 1000000n, BigInt(signal.pre)), 4) + '%'
        : '—'
    const flag = (date: string) => {
      const day = entries.get(date)
      const prev = date === a ? signal : entries.get(a)
      if (!day) return '缺行'
      if (day.halted) return '停牌'
      const errors = []
      if (!prev || day.pre !== prev.last) errors.push('前收待核')
      if (day.high === day.low) errors.push('单一价')
      if (BigInt(day.volume) < 10000n) errors.push('量不足')
      return (
        (date === a ? price4(day.open) : price4(day.last)) +
        (errors.length ? ' · ' + errors.join('、') : '')
      )
    }
    item.append(
      amount(
        '前收 / 收盘',
        signal ? (signal.halted ? '停牌' : price4(signal.pre) + ' / ' + price4(signal.last)) : '缺行',
      ),
      amount('当日涨幅', rate),
      amount('次日开盘', flag(a)),
      amount('再一日收盘', flag(z)),
    )
    marks.append(item)
  }
  proof.append(
    details(
      '查看四份日线依据',
      marks,
      note(
        '价格单位为元。涨幅只用当日收盘与文件前收。按未舍入比值排序，同分按代码升序。观察两日的前收须连续，且排除单一价和每日不足 10,000 股的记录。',
      ),
    ),
  )
  return proof
}
function steps(review: YearReview, rows: YearRow[]) {
  const section = block('逐组检查')
  const body = box('yr-focus')
  const slots = box('yr-selected')
  let index = 0,
    mode = 0
  const chosen = () => rows.filter(r => mode === 0 || (mode === 1 ? !!r.issue : !r.issue))
  const update = () => {
    const list = chosen()
    const row = list[index]
    if (!row) {
      body.replaceChildren(note('此范围没有符合筛选的窗口。'))
      slots.replaceChildren()
      return
    }
    const range = choice(
      '观察窗口',
      list.map((_, i) => i),
      index,
      i => list[i].days[0] + (list[i].issue ? ' · 缺口' : ''),
      next => {
        index = next
        render()
      },
    )
    const move = (diff: number) => {
      index += diff
      render()
    }
    const prev = button('上一组', () => move(-1))
    const next = button('下一组', () => move(1))
    const render = () => {
      const item = list[index]
      const select = range.querySelector('select')!
      select.value = String(index)
      prev.disabled = index === 0
      next.disabled = index === list.length - 1
      body.replaceChildren(detail(review, item))
    }
    slots.replaceChildren(range, box('yr-arrows', prev, next))
    render()
  }
  const filter = choice(
    '筛选',
    [0, 1, 2],
    mode,
    i => modes[i],
    i => {
      mode = i
      index = 0
      update()
    },
  )
  section.append(h('逐组检查'), box('yr-seek', filter, slots), body)
  update()
  function locate(i: number) {
    mode = 0
    index = i
    filter.querySelector('select')!.value = '0'
    update()
    const target = slots.querySelector('select')!
    target.focus({ preventScroll: true })
    section.scrollIntoView({ block: 'start' })
  }
  return { section, locate }
}
function resultView(review: YearReview, personal: boolean) {
  let selected = 2,
    period = 0
  const content = box('yr-content')
  const summary = box('yr-summary')
  const run = () => {
    const stage = review.report.stages[selected]
    const selectStage = choice(
      '复核区间',
      [0, 1, 2],
      selected,
      i => stages[i],
      i => {
        selected = i
        period = 0
        run()
        content.querySelector<HTMLSelectElement>('select')!.focus({ preventScroll: true })
      },
    )
    const range = box('yr-ranges')
    const controls: HTMLButtonElement[] = []
    function show() {
      const stats = period ? stage.quarters[period - 1] : stage.all
      const rows = period
        ? stage.rows.filter(r => Math.ceil(Number(r.days[0].slice(5, 7)) / 3) === period)
        : stage.rows
      controls.forEach((b, i) => b.setAttribute('aria-pressed', String(i === period)))
      const over = box(
        'yr-caption',
        h(period ? '第 ' + period + ' 季度 · 按信号日' : '共同口径'),
        el('span', 'yr-samples', stats.valid + ' / ' + stats.groups + ' 组可比'),
      )
      const skip = stage.unused
      const counts = note(
        '缺口 ' +
          (stats.groups - stats.valid) +
          ' 组。' +
          (!period && skip.length
            ? '段尾 ' + skip.join('、') + ' 不足三日，未使用。'
            : '首选确定后不因后续缺行重选。'),
      )
      const summaryCards = box('yr-results', verdict(stats, 0), verdict(stats, 1))
      const baseline = box(
        'yr-baseline',
        el('span', '', '指定对照 ' + review.report.names[3]),
        el(
          'b',
          '',
          stats.valid ? '平均扣费后 ' + meanBP(stats.lines[3].net, stats.valid) + ' 基点' : '无可比窗口',
        ),
      )
      const rules = note(
        selected === 2 && !period
          ? '净差为扣费后相对指定对照的平均差额。年内至少 60 组，每季至少 10 组。先要求平均差为正，非平局再做单侧符号检验，每版门槛 2.5%。'
          : '本段只描述同一批窗口的差异。结论只在 2026 全年区间判定，不能挑季度替代。',
      )
      const walk = steps(review, rows)
      const supplement =
        selected === 2 && !period
          ? [yearGapsPanel(rows, review.report.names[3], meanBP, walk.locate)]
          : []
      summary.replaceChildren(
        over,
        summaryCards,
        baseline,
        rules,
        ...supplement,
        costs(stats),
        counts,
        walk.section,
      )
    }
    if (selected === 2) {
      for (const [i, data] of [stage.all, ...stage.quarters].entries()) {
        const label = i ? '第 ' + i + ' 季度' : '全年'
        const b = button(
          '',
          () => {
            period = i
            show()
          },
          'yr-tile',
        )
        b.setAttribute('aria-label', label + '，' + data.valid + ' 组可比')
        b.append(el('span', '', label), el('b', '', data.valid + ' / ' + data.groups))
        controls.push(b)
        range.append(b)
      }
    }
    const badge = el('span', 'yr-source', personal ? '本人四表 · 事后重放' : '内置虚构四表')
    content.replaceChildren(box('yr-head', badge, selectStage), range, summary)
    show()
  }
  run()
  return content
}

function restrictions() {
  return details(
    '格式与使用范围',
    note(
      '先指定对照，再准备两年的纯行情文件，每张只含一只股票。UTF-8 CSV，最多 256 KiB、512 行。缺少日期会留下缺口。请勿选择持仓、账户、委托或含个人资料的文件。',
    ),
    el('code', 'yr-header', dailyProofHeader),
    note(
      '日期示例 2026-01-05，市场代码格式 sh.600667 或 sz.000001。价格为元，最多四位小数，成交量为股，adjustflag 固定为 3。tradestatus 为 1 表示交易，为 0 表示停牌。可用四份匿名模板 Q01、Q02、Q03、REF 试导，不能混用。',
    ),
    note(
      '两版在同一三只候选中按当日涨幅取最高及最低。每三天一组，使用下一开市日开盘和再下一日收盘。无论结果好坏均保留。每组按相同费用假设，不复利。单侧检验假设非平局符号独立且等可能，按两版分摊 5% 门槛。非重叠不保证独立。',
    ),
    note(
      '不核实历史成分、当时可用性或风险匹配。本人文件只在当前页面核对，不联网、不归档，不计作新盲样。不生成提醒、下单或交易建议。',
    ),
  )
}

export function mountYear(host: HTMLElement) {
  const root = box('yr-root')
  const output = box('yr-display')
  const feedback = el('p', 'yr-status')
  feedback.setAttribute('role', 'status')
  const error = el('p', 'yr-error')
  error.setAttribute('role', 'alert')
  const chooser = box('yr-files')
  const choices: (File | null)[] = slots.map(() => null)
  const labels: HTMLSpanElement[] = []
  let generation = 0,
    disposed = false
  const reset = () => {
    generation++
    choices.fill(null)
    labels.forEach(n => {
      n.textContent = '未选择'
    })
    calculate.disabled = true
    output.replaceChildren()
    error.textContent = ''
    feedback.textContent = ''
  }
  const useExample = () => {
    reset()
    chooser.hidden = true
    files.setAttribute('aria-expanded', 'false')
    try {
      output.append(resultView(inspectYear(yearExample()), false))
    } catch {
      error.textContent = '内置样例未能通过检查，请复核文件。'
    }
  }
  const clear = button('清除四表', () => {
    reset()
    chooser.hidden = true
    files.setAttribute('aria-expanded', 'false')
    feedback.textContent = '已清除文件和结果。'
  })
  const files = button('使用本机四表', () => {
    reset()
    chooser.hidden = false
    files.setAttribute('aria-expanded', 'true')
    feedback.textContent = '只选择本人有权研究的日线。所选文件不外发，不保存。'
  })
  const example = button('虚构样例', useExample)
  async function check() {
    if (choices.some(f => !f) || disposed) return
    const turn = ++generation
    calculate.disabled = true
    error.textContent = ''
    feedback.textContent = '正在本机检查四张表…'
    output.replaceChildren()
    try {
      const data = await Promise.all(
        choices.map(async file => new Uint8Array(await file!.arrayBuffer())),
      )
      if (disposed || turn !== generation) return
      const report = inspectYear(data)
      reset()
      output.append(resultView(report, true))
      feedback.textContent = '本机复核完成。已释放所选文件，清除或关闭即可移除结果。'
      chooser.hidden = true
      files.setAttribute('aria-expanded', 'false')
      files.focus({ preventScroll: true })
    } catch (e) {
      if (disposed || generation !== turn) return
      calculate.disabled = false
      feedback.textContent = ''
      error.textContent = e instanceof BarFileError ? e.message : '无法读取，未采用这批文件。'
    }
  }
  const calculate = button('核对四份文件', () => void check(), 'yr-run')
  for (const [i, title] of slots.entries()) {
    const select = el('input')
    select.type = 'file'
    select.accept = '.csv'
    select.hidden = true
    select.setAttribute('aria-label', title + ' CSV')
    const label = el('span', 'yr-muted', '未选择')
    labels.push(label)
    select.addEventListener('change', () => {
      const item = select.files?.[0]
      select.value = ''
      if (!item || disposed) return
      generation++
      choices[i] = null
      output.replaceChildren()
      error.textContent = ''
      label.textContent = '未选择'
      feedback.textContent = ''
      if (!/\.csv$/i.test(item.name) || item.size > dailyProofLimit || !item.size) {
        error.textContent = title + '需选非空 CSV，每份不超过 256 KiB。'
      } else {
        choices[i] = item
        label.textContent = '已选择'
      }
      calculate.disabled = choices.some(f => !f)
    })
    chooser.append(
      box(
        'yr-choose',
        button(title, () => select.click()),
        select,
        label,
      ),
    )
  }
  chooser.append(calculate)
  const banner = box('yr-tools', example, files, clear)
  root.append(
    banner,
    feedback,
    error,
    chooser,
    restrictions(),
    output,
    note('B-YEAR/1 · 仅供历史研究。文件和样例均不连接账户，不调用模型。'),
  )
  host.replaceChildren(root)
  useExample()
  return () => {
    disposed = true
    reset()
    host.replaceChildren()
  }
}
