import audit from '../../../../docs/evidence/p2/tied-sample.json'
import { box, button, choice, details, el, paragraph } from './quarterElements'
import { clock, compareOrder, name, providers, type Demo, type Snapshot } from './tiedSample'

type Member = Snapshot['ranking'][number]
const text = (s: string) => paragraph(s, 'tie-copy')
const h = (s: string) => el('h4', 'tie-title', s)
const stat = (k: string, v: string, n: string) =>
  box('tie-stat', el('span', '', k), el('strong', '', v), el('small', '', n))

function shift(s: Snapshot, alternative: Member[], label: string, personal: boolean) {
  const diff = compareOrder(s, alternative)
  const chips = box('tie-strip')
  chips.setAttribute('aria-hidden', 'true')
  for (const m of s.selected) {
    const changed = !diff.other.has(m.id)
    chips.append(el('span', changed ? 'tie-lost' : 'tie-safe', changed ? '×' : ''))
  }
  const group = box(
    'tie-change',
    box('tie-statline', el('b', '', label), el('strong', '', '换出 ' + diff.replaced.length + ' 只')),
    chips,
  )
  const list = (members: Member[]) => members.map(r => name(r.id, personal)).join('、')
  if (diff.replaced.length) {
    group.append(
      details('查看换出和换入', text('换出　' + list(diff.replaced)), text('换入　' + list(diff.added))),
    )
  } else {
    const changed = alternative.slice(0, s.take).some((x, i) => x.id !== s.selected[i].id)
    group.append(text(changed ? '同一批成员，顺序有变。' : '入选成员和顺序均相同。'))
  }
  return group
}

function browse(s: Snapshot, personal: boolean) {
  const focus = box('tie-detail')
  focus.setAttribute('role', 'status')
  const slider = el('input', 'tie-slider')
  slider.type = 'range'
  slider.setAttribute('aria-label', '正式名次')
  slider.min = '1'
  slider.max = String(s.ranking.length)
  const prev = button('上一名', () => move(index - 1))
  const next = button('下一名', () => move(index + 1))
  const last = s.selected.length - 1
  const reset = button('入选末位', () => move(last))
  const mark = el('b', 'tie-place')
  let index = last
  function move(i: number) {
    index = Math.max(0, Math.min(i, s.ranking.length - 1))
    slider.value = String(index + 1)
    const r = s.ranking[index]
    const status = index <= last ? '入选' : '未入选'
    const position = s.byFile.findIndex(x => x.id === r.id) + 1
    const who = name(r.id, personal)
    mark.textContent = '第 ' + (index + 1) + ' / ' + s.ranking.length + ' 名'
    slider.setAttribute('aria-valuetext', '第 ' + (index + 1) + ' 名，' + who + '，' + status)
    prev.disabled = index === 0
    next.disabled = index === s.ranking.length - 1
    focus.replaceChildren(
      box(
        'tie-focus',
        el('b', '', who + '　' + status),
        el('b', '', r.score + ' 分 · 第 ' + r.revision + ' 版'),
      ),
      text(
        clock(r.published) + ' 公布　' + clock(r.received) + ' 收到　' + clock(r.available) + ' 可用',
      ),
      text(
        '文件第 ' +
          r.line +
          ' 行。若同分先取靠前的行，它排第 ' +
          position +
          ' 名，' +
          (position <= last + 1 ? '会入选。' : '会落选。'),
      ),
    )
  }
  slider.addEventListener('input', () => move(slider.valueAsNumber - 1))
  move(last)
  const area = el('section', 'tie-browse')
  area.setAttribute('aria-label', '逐名核对')
  area.append(
    box('tie-statline', h('逐名核对'), mark),
    focus,
    slider,
    box('tie-move', prev, reset, next),
  )
  return area
}

const labels = {
  clean: '正常回执',
  order: '编号倒序',
  wrong: '总分有误',
  duplicate: '重复编号',
  outside: '陌生编号',
  batch: '上交另一批',
  model: '模型变化',
  usage: '用量不符',
  cut: '截断',
  late: '满 60 秒',
  none: '未收到',
}
type Case = keyof typeof labels
const states: Record<string, string> = {
  same: '答案一致',
  different: '答案不符',
  task: '题目标记不符',
  labels: '编号无效',
  shape: '格式不符',
  wire: '回执未通过',
  missing: '没有答卷',
}

function receipt(d: Demo) {
  const result = audit[d.stop]
  const card = box('tie-proof')
  card.setAttribute('role', 'status')
  const provider = providers[d.provider]
  const instruction = details(
    '查看 40 项匿名题面',
    text(
      '合成通道只核对总分和严格高于均分的编号。40 个临时编号按编号顺序排列，不含本机排名和身份。规则公开，不能用于真实匿名。',
    ),
  )
  const grid = box('tie-labels')
  const sum = d.local.sum
  for (const m of d.question) {
    const high = m.score * d.question.length > sum
    grid.append(
      box(
        high ? 'tie-above' : 'tie-cell',
        el('span', '', m.label),
        el('b', '', String(m.score) + (high ? ' ↑' : '')),
      ),
    )
  }
  instruction.append(grid)
  const data = result.checks[d.provider]
  function show(k: Case) {
    const r = data[k]
    const status = r.seconds === null ? '未收到' : r.seconds >= 60 ? '迟交' : '按时到达'
    const ok = r.result === 'same' && r.seconds !== null && r.seconds < 60
    card.replaceChildren(
      box(
        'tie-statline',
        el('b', '', states[r.result]),
        el('strong', ok ? 'tie-ok' : 'tie-bad', ok ? '通过复核' : '不采纳'),
      ),
      text(
        (r.seconds === null ? '到达时间未知' : r.seconds + ' 秒 · ' + status) +
          '　' +
          (r.tokens === null ? '用量待核' : '合成用量 ' + r.tokens + ' 词元'),
      ),
    )
  }
  show('clean')
  const control = choice('回执情景', Object.keys(labels) as Case[], 'clean', v => labels[v], show)
  const checks = box(
    'tie-checks',
    h(provider + ' · 合成答卷'),
    text(
      '40 项总分 ' +
        sum +
        '，高于均分的有 ' +
        d.local.above +
        ' 项。' +
        (d.trial === 0
          ? '切换回执，查看到达、用量和答案。'
          : '本批只核对正常答卷。选第 1 批可切换迟交、错题等情景。'),
    ),
  )
  if (d.trial === 0) checks.append(control)
  checks.append(card, instruction, text('回答不能改变本机名单。回执和用量均为虚构，不调用模型。'))
  return checks
}

export function result(s: Snapshot, d?: Demo) {
  const personal = !d
  const last = s.selected.at(-1)
  const tail = s.ranking[s.selected.length]
  if (!last) return text('此时没有有效成员。退出 ' + s.removed + ' 只，不计算候选或等权基准。')
  const stats = box(
    'tie-stats',
    stat(
      '第 ' + s.selected.length + ' 名',
      name(last.id, personal),
      tail ? '下一名 ' + name(tail.id, personal) : '已到末位',
    ),
    stat('同分入选', s.slots + ' / ' + s.tied + ' 只', '边界 ' + s.boundary + ' 分'),
    stat('每只对照权重', '1 / ' + s.ranking.length, '退出 ' + s.removed + ' 只'),
  )
  const alternate = box('tie-compare', shift(s, s.byFile, '若按文件行序', personal))
  if (d) alternate.append(shift(s, d.byAlias, '若按临时编号', false))
  const diff = box(
    'tie-what',
    h('同分时换个顺序，会换掉谁？'),
    text('每格对应一名正式入选者，按名次排列。带 × 的会被换出。'),
    alternate,
  )
  const root = box('tie-result', stats, diff, browse(s, personal))
  if (d) {
    const proof = audit[d.stop]
    root.append(
      receipt(d),
      details(
        '复查 32 批结果',
        text('每批打乱行序，再分别给三路换号。本机名单、顺序和全部等权成员保持相同。'),
        text(
          '误按文件行序，每批换出 ' +
            proof.file.low +
            ' 至 ' +
            proof.file.high +
            ' 只。误按编号，96 组中每组换出 ' +
            proof.aliases.low +
            ' 至 ' +
            proof.aliases.high +
            ' 只。',
        ),
        text(
          '截止当天 15:20:00，TEST001 退出，TEST007 降至 98 分，TEST240 升至 101 分。一秒后 TEST001 以 102 分回到池中，TEST240 回到 100 分，TEST250 升至 101 分。',
        ),
      ),
    )
  }
  return root
}
