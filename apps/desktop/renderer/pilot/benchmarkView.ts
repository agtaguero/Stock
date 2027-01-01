import { box, button, el, paragraph, details } from './quarterElements'
import { category, causes, meters, portion, reasons, summarize, type Row, type Cell } from './benchmark'

function resultLabels(r: Row, names: string[]) {
  const mode = category(r)
  if (mode === 'left' || mode === 'right') {
    const label = names[mode === 'left' ? 0 : 1].slice(0, 1)
    return [label + '对', '只有' + label + '答对']
  }
  if (mode === 'both') return ['都对', '双方都答对']
  if (mode === 'neither') return ['都错', '双方都答错']
  if (mode === 'excluded') return ['干预', '有干预，退出严格配对']
  const states = r.sides.map(c => c.state)
  const why = states.includes('absent')
    ? '缺交'
    : states.some(s => s !== 'timely' && s !== 'late')
      ? '无效'
      : '迟交'
  return [why, (why === '无效' ? '答卷无效' : '有人' + why) + '，无法配对']
}
const title = (label: string) => el('h4', 'bm-title', label)
const copy = (text: string) => paragraph(text, 'bm-copy')
const label = (value: string, help: string) =>
  box('bm-meter', el('span', 'bm-tag', help), el('b', '', value))
const entry = (name: string, value: string) =>
  box('bm-entry', el('span', 'bm-tag', name), el('b', '', value))
const ratio = (n: number, d: number) => (d ? n + ' / ' + d + ' · ' + portion(n, d) : '—')
const qty = (n: number | null, unit: string) => (n === null ? '待核' : n + ' ' + unit)
const separate = (n: number) => n.toLocaleString('zh-CN')
type Report = ReturnType<typeof summarize>

function billing(rows: Row[], i: 0 | 1, report: Report, own: boolean) {
  const data = i ? report.right : report.left
  const items = meters(rows, i)
  const counted = items.filter(c => c.tokens !== null).length,
    charged = items.filter(c => c.fee !== null).length
  const fee = charged ? separate(data.fees) + ' 分' : '待核'
  const tokens = counted ? separate(data.tokens) : '待核'
  return box(
    'bm-bill',
    entry(own ? '已列费用' : '已知模拟费', fee + ' · ' + charged + '/' + items.length + ' 笔'),
    entry('已知用量', tokens + ' · ' + counted + '/' + items.length + ' 笔'),
    entry('待核笔数', data.unknown + ' 笔'),
    entry('原样重送', own ? '未采集' : data.copies + ' 次'),
  )
}

function scorecard(name: string, rows: Row[], i: 0 | 1, report: Report) {
  const m = i ? report.right : report.left
  const rate = box(
    'bm-rate',
    el('strong', '', portion(m.correct, report.common)),
    el(
      'span',
      'bm-tag',
      report.common ? m.correct + ' / ' + report.common + ' 共同题正确' : '没有共同题',
    ),
  )
  return box(
    'bm-card',
    title(name),
    rate,
    entry('按时交卷', ratio(m.timely, rows.length)),
    entry('按时无干预且正确', ratio(m.usable, rows.length)),
    box(
      'bm-totals',
      ...[
        [m.late, '迟交'],
        [m.absent, '未见'],
        [m.invalid, '无效'],
        [m.affected, '干预'],
        [m.wrong, '错答'],
      ].map(([v, k]) => label(String(v), String(k))),
    ),
  )
}

function oneCell(name: string, c: Cell, r: Row) {
  const check = c.answer === null ? '未采用' : c.answer === r.expected ? '答对' : '答错'
  const lag = c.seconds === null ? '' : ' · ' + c.seconds + ' 秒'
  const info = box(
    'bm-cell',
    title(name),
    entry('主答', reasons[c.state] + (c.state === 'conflict' ? ' · 首次 ' + c.seconds + ' 秒' : lag)),
    entry(check, c.answer === null ? '—' : c.answer + ' 分'),
    entry('用量 / 费用', qty(c.tokens, '单位') + ' / ' + qty(c.fee, '分')),
  )
  if (c.cause)
    info.append(
      copy(
        c.cause
          .split('+')
          .map(k => causes[k])
          .join('、') + '，不作独立证据。',
      ),
    )
  if (c.copies) info.append(copy('第 ' + c.last + ' 秒收到相同回执，不重复计分或计费。'))
  if (c.state === 'conflict')
    info.append(
      copy('第 ' + c.last + ' 秒出现不同回执。曾见用量 ' + c.observed.join('、') + '，本题暂不合计。'),
    )
  if (c.state === 'identity') info.append(copy('报文完整，题号与任务不符。只保留经核对的用量。'))
  if (c.state === 'late')
    info.append(copy(c.seconds === 60 ? '恰好 60 秒，已到截止点。' : '超过 60 秒，仍保留用量。'))
  return info
}

function question(r: Row, names: string[]) {
  const formula = r.facts
    ? r.facts[0] + ' − ' + r.facts[1] + ' = ' + r.expected + ' 分'
    : '本人核对值 ' + r.expected + ' 分'
  const head = box(
    'bm-head',
    title('第 ' + r.number + ' 题 · ' + resultLabels(r, names)[1]),
    el('b', 'bm-formula', formula),
  )
  const output = box(
    'bm-answer',
    head,
    box('bm-grid', ...r.sides.map((c, i) => oneCell(names[i], c, r))),
  )
  const extra = r.reviewer
  if (extra)
    output.append(
      copy(
        '同版加审 · ' +
          extra.seconds +
          ' 秒，答案 ' +
          extra.answer +
          ' 分。用量 ' +
          extra.tokens +
          '，模拟费 ' +
          extra.fee +
          ' 分。原主答和证据数不变。',
      ),
    )
  return output
}

function chooser(rows: Row[], names: string[], initial: number) {
  const target = box('bm-current')
  target.setAttribute('aria-live', 'polite')
  const strip = box('bm-strip')
  strip.setAttribute('role', 'group')
  strip.setAttribute('aria-label', '逐题核对')
  function select(i: number, focus = false) {
    cells.forEach((node, j) => {
      node.setAttribute('aria-pressed', String(i === j))
      node.tabIndex = i === j ? 0 : -1
    })
    target.replaceChildren(question(rows[i], names))
    if (focus) cells[i].focus()
  }
  const cells = rows.map((r, i) => {
    const state = category(r)
    const node = button(String(r.number), () => select(i), 'bm-q')
    node.dataset.outcome = state
    node.setAttribute('aria-label', '第 ' + r.number + ' 题 · ' + resultLabels(r, names)[1])
    node.append(el('span', '', resultLabels(r, names)[0]))
    node.addEventListener('keydown', event => {
      const step = Number(getComputedStyle(strip).gridTemplateColumns.split(' ').length)
      const moves: Record<string, number> = {
        ArrowLeft: i - 1,
        ArrowRight: i + 1,
        Home: 0,
        End: rows.length - 1,
        ArrowDown: i + step,
        ArrowUp: i - step,
      }
      if (Object.hasOwn(moves, event.key) && !event.altKey && !event.ctrlKey && !event.metaKey) {
        event.preventDefault()
        select(Math.max(0, Math.min(rows.length - 1, moves[event.key])), true)
      }
    })
    return node
  })
  strip.append(...cells)
  select(Math.min(initial, rows.length) - 1)
  return box(
    'bm-chooser',
    box('bm-head', title('逐题看依据'), el('span', 'bm-tag', '点题号或用方向键 · 单位为分')),
    strip,
    target,
  )
}

function discordant(report: Report, names: string[]) {
  const [both, a, b, neither] = report.outcomes
  const data = box(
    'bm-totals',
    label(String(both), '都对'),
    label(String(a), '仅' + names[0][0] + '对'),
    label(String(b), '仅' + names[1][0] + '对'),
    label(String(neither), '都错'),
  )
  const limit = report.review ? '达到进一步独立复核的样本门槛。' : '样本未达到进一步复核的门槛。'
  const tail = report.tail
  let text = report.common ? '没有方向不同的题，双侧尾部不适用。' : '没有共同题，证据不足。'
  if (tail) {
    const pct = portion(tail[0], tail[1])
    text =
      '方向不同 ' +
      (a + b) +
      ' 题。假设两个方向等可能，双侧尾部为 ' +
      tail[0] +
      ' / ' +
      tail[1] +
      '（' +
      (pct === '0.00%' ? '小于 0.01%' : pct) +
      '）。'
  }
  return details(
    '差异有多大',
    data,
    copy(text + limit),
    copy(
      '仅统计共同题。约定至少 17 份共同题和 8 份方向不同的答卷。这组题不能证明真实模型能力，也不能用于换任。',
    ),
  )
}

export function show(rows: Row[], names: string[], initial: number, own: boolean) {
  if (!rows.length)
    return box('bm-empty', title('还没有到期的题'), copy('每方共领 20 题。第 1 分钟结束时第一题到期。'))
  const r = summarize(rows)
  const head = box(
    'bm-head',
    title('共同可比 ' + r.common + ' 题'),
    el('span', 'bm-tag', '各领 20 题 · 到期 ' + rows.length + ' · 干预剔除 ' + r.excluded),
  )
  const scoring = box('bm-grid', scorecard(names[0], rows, 0, r), scorecard(names[1], rows, 1, r))
  const status = r.common
    ? '配对正确率只看共同题。按时率以全部到期题为分母，满 60 秒算迟交。'
    : '证据不足，没有共同题。按时率仍按全部到期题计算。'
  const cost = box(
    'bm-grid',
    ...names.map((name, i) => box('bm-cost', title(name), billing(rows, i === 0 ? 0 : 1, r, own))),
  )
  const body = box(
    'bm-data',
    head,
    scoring,
    copy(status),
    chooser(rows, names, initial),
    box(
      'bm-head',
      title(own ? '本人自报用量与费用' : '用量与模拟费用'),
      el('span', 'bm-tag', '含迟交和加审 · 未知不按零算'),
    ),
    cost,
    discordant(r, names),
    details(
      '怎样读这些数字',
      copy(
        '共同题要求双方按时交卷，且都没有受干预。单侧的按时无干预正确率，只要求该侧符合条件。迟交、未见和无效不算按时。错答和干预另记，可能重合。',
      ),
      copy(
        '错答计入所有已核准主答中的错误，包括迟交和受干预的答卷。发生冲突先撤出整题，逐题展开可看曾见用量。待核笔数按任一计量缺失统计。',
      ),
      copy(
        own
          ? '自报表只能对数字做算术核对，原始回执、版本、计费与隔离条件均未核实。'
          : '合成版本为通道英文小写名加 -synthetic-b1，通义千问用 qwen。甲乙丙每份可核回执分别模拟计费 2、3、4 分。早期观察只计当时已到期的题。',
      ),
    ),
  )
  return body
}
