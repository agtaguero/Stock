import { box, button, choice, details, el, paragraph } from './quarterElements'
import { fees, stress, stressYear } from './yearGaps'
import { type YearRow } from './yearReview'

function signed(v: string | number) {
  const n = String(v)
  return n.startsWith('-') ? '−' + n.slice(1) : n === '0' ? n : '+' + n
}
const note = (s: string) => paragraph(s, 'yr-note')
const heading = (s: string) => el('h4', 'yr-title', s)

export function yearGapsPanel(
  rows: YearRow[],
  benchmark: string,
  mean: (total: string, n: number) => string,
  locate: (index: number) => void,
) {
  let model: 0 | 1 = 1,
    ref: 2 | 3 = 3,
    fee = 0,
    level = -200
  const switches = box(
    'gap-switches',
    choice(
      '研究版本',
      [0, 1] as const,
      model,
      v => (v ? 'B2 · 当日较弱' : 'B1 · 当日较强'),
      v => {
        model = v
        draw()
      },
    ),
    choice(
      '试算对照',
      [3, 2] as const,
      ref,
      v => (v === 3 ? '指定 · ' + benchmark : '三只等权'),
      v => {
        ref = v
        draw()
      },
    ),
    choice(
      'B 队额外成本',
      fees,
      fee,
      v => signed(v) + ' 基点',
      v => {
        fee = v
        draw()
      },
    ),
  )
  const header = box('gap-head')
  const test = box('gap-scenario')
  const tail = box('gap-detail')
  const outcome = box('gap-metric')
  const jump = choice(
    '每个缺口的假设净差',
    stress,
    level,
    k => signed(k) + ' 基点',
    v => {
      level = v
      draw()
    },
  )
  const levelLine = box('gap-pair', jump, outcome)
  const edge = box('gap-edge')
  const area = el('section', 'gap-panel')
  area.setAttribute('aria-label', '跨年敏感度试算')
  header.setAttribute('aria-live', 'polite')
  outcome.setAttribute('aria-live', 'polite')
  area.append(
    switches,
    note('全年同一批窗口，双方各扣 25 基点，B 队再扣所选费用。平均领先不能说明盈利或通过检验。'),
    header,
    test,
    tail,
    note('试算只用于检查结论对假设的依赖。上方原表与判定不变。等权另列参考。100 基点为 1 个百分点。'),
  )
  function draw() {
    const check = stressYear(rows, model, ref, fee)
    const { valid, missing, minimum, removal, total } = check
    header.replaceChildren()
    tail.replaceChildren()
    if (total === null) {
      header.append(heading('没有可比窗口'), note('无法计算领先、费用或缺口临界值。'))
      test.replaceChildren()
      return
    }
    const sumModel = rows.reduce(
      (sum, row) => sum + (row.gross ? BigInt(row.gross[model]) - BigInt(25 + fee) * 10000n : 0n),
      0n,
    )
    const netA = mean(String(sumModel), valid)
    const netB = mean(String(sumModel - BigInt(total)), valid)
    const side = BigInt(total) > 0n ? '领先' : BigInt(total) < 0n ? '落后' : '打平'
    header.append(
      box(
        'gap-metric',
        el('span', 'yr-muted', valid + ' 组可比 · 平均净差'),
        el('strong', '', mean(total, valid) + ' 基点'),
        el('span', 'yr-muted', check.wins + ' 胜 · ' + check.ties + ' 平 · ' + check.losses + ' 负'),
      ),
      box(
        'gap-rule',
        el('b', '', 'B' + (model + 1) + ' 相对' + side),
        el(
          'span',
          '',
          check.cost === '0'
            ? '没有额外成本时也未领先。'
            : '额外成本达到 ' + check.cost + ' 个整基点，原有领先消失。',
        ),
        el('span', 'yr-muted', '扣费后每组平均变化（基点）'),
        el('b', 'gap-net', 'B' + (model + 1) + ' ' + netA + '　对照 ' + netB),
      ),
    )
    header.dataset.positive = String(BigInt(total) > 0n)
    if (minimum !== null) {
      const threshold = BigInt(minimum)
      const current = check.scenarios[stress.findIndex(x => x === level)]
      const positive = BigInt(current) > 0n
      outcome.dataset.positive = String(positive)
      outcome.replaceChildren(
        el('span', 'yr-muted', '假设下全部 ' + rows.length + ' 组平均净差'),
        el('strong', '', mean(current, rows.length) + ' 基点'),
        el('span', '', positive ? '为正差' : BigInt(current) === 0n ? '刚好打平' : '为负差'),
      )
      edge.replaceChildren(
        el('span', '', '每组 ' + signed(String(threshold - 1n)) + ' 时未领先'),
        el('b', '', '每组 ' + signed(minimum) + ' 时刚好转正'),
      )
      if (!test.contains(levelLine))
        test.replaceChildren(
          heading(missing + ' 组缺口能改变方向吗？'),
          levelLine,
          edge,
          note('假设每个缺口的相对差相同且已扣完费用。上面两格是相邻整基点，缺口仍留空。'),
        )
    } else test.replaceChildren(heading('全年没有缺口'), note('不需要试算未观察窗口。'))
    const quarters = box('gap-quarters')
    check.omitted.forEach((q, i) =>
      quarters.append(
        box(
          'gap-quarter',
          el('span', 'yr-muted', '去掉第 ' + (i + 1) + ' 季度'),
          el('b', '', q.total === null ? '无可比组' : mean(q.total, q.count)),
          el('span', 'yr-muted', '余 ' + q.count + ' 组'),
        ),
      ),
    )
    const info = box('gap-pivots')
    if (removal.state === 'reversed') {
      const at = removal.taken
      info.append(
        heading('去掉最有利的 ' + at + ' 组就不再领先'),
        note(
          (at === 1 ? '原平均净差 ' : '去掉前 ' + (at - 1) + ' 组后平均净差 ') +
            mean(removal.before, valid - at + 1) +
            '，再去一组为 ' +
            mean(removal.remaining, valid - at) +
            '。',
        ),
        box(
          'gap-actions',
          button('看贡献最大组 · ' + rows[removal.first].days[0], () => locate(removal.first)),
          ...(at === 1
            ? []
            : [button('看临界组 · ' + rows[removal.last].days[0], () => locate(removal.last))]),
        ),
      )
    } else if (removal.state === 'all')
      info.append(
        heading('保留任何一组都仍领先'),
        note('所有可比组的差都为正。'),
        button('看贡献最大组 · ' + rows[removal.first].days[0], () => locate(removal.first)),
      )
    else info.append(heading('当前均值没有领先'), note('不再剔除有利窗口。'))
    tail.append(heading('逐季剔除后，剩余窗口的平均净差'), quarters, info)
  }
  draw()
  return details('复核领先能否维持', area)
}
