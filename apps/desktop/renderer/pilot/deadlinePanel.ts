import { box, button, choice, el, paragraph, details, field } from './quarterElements'
import {
  timing,
  initial,
  controls,
  decision,
  signature,
  chief,
  cause,
  read,
  choices,
  scenarios,
  clock,
  moments,
  type Snapshot,
  type Scenario,
  type Stamp,
} from './deadlineCases'

function verdict(s: Snapshot) {
  const [label, amount] = decision(s)
  const head = box('dl-head', el('b', '', label), el('b', '', amount))
  const result = box('dl-outcome', head, paragraph(cause(s)))
  result.dataset.blocked = String(s.result.blocked !== null)
  return result
}
function stops(s: Snapshot) {
  return box(
    'dl-stops',
    field('团队截止 · ' + clock(timing.team), signature(s)),
    field('总监截止 · ' + clock(timing.director), chief(s)),
    field('使用核验 · ' + clock(timing.use), s.result.blocked === null ? '通过本轮核验' : '未通过核验'),
  )
}
function item(row: Snapshot['ledger'][number], at: number) {
  const { name, vendor, ready, state, stream, meter } = row
  const closed: Record<string, string> = {
    revoked: '已撤权',
    expired: '权限到期',
    restart: '接管后停用',
    stopped: '全局停止',
  }
  const label = state.closed
    ? (closed[state.closed] ?? '已停用')
    : state.usable
      ? '复核通过'
      : state.streams === 2
        ? '待计量'
        : state.meters === 2
          ? '待答卷'
          : '待两项'
  const head = box('dl-role', el('b', '', name), el('small', '', vendor))
  const stamp = el('span', 'dl-stamp', label)
  stamp.dataset.ready = String(state.usable)
  const arrival = (n: number | null) => (n !== null && n <= at ? clock(n) : '未收到')
  return box(
    'dl-item',
    box('dl-row', head, stamp),
    field('答卷', arrival(stream)),
    field('计量', arrival(meter)),
    field('完成复核', ready !== null && ready <= at ? clock(ready) : '—'),
    box(
      'dl-cost',
      field('已知 token', String(state.tokens)),
      field('本周已核销', state.weekly + ' 单位'),
      field('仍待核对', state.held + ' 单位'),
    ),
  )
}

export function mountDeadline(root: HTMLElement) {
  let key: Scenario = 'grid'
  const times: [Stamp, Stamp, Stamp, Stamp] = [...initial]
  let slot: 0 | 1 | 2 = 0
  const status = box('dl-status')
  status.setAttribute('role', 'status')
  status.setAttribute('aria-atomic', 'true')
  const accounts = box('dl-accounts')
  const ledger = box('dl-data')
  ledger.setAttribute('aria-live', 'polite')
  const presets = choice<Scenario>(
    '复核情景',
    Object.keys(scenarios) as Scenario[],
    key,
    v => scenarios[v],
    v => {
      key = v
      render()
    },
  )
  const pick = box(
    'dl-choice',
    ...choices.map((label, i) =>
      choice<Stamp>(label, controls, times[i]!, clock, v => {
        times[i] = v
        render()
      }),
    ),
  )
  const reset = button(
    '还原示例',
    () => {
      key = 'grid'
      slot = 0
      presets.querySelector('select')!.value = 'grid'
      pick.querySelectorAll('select').forEach((v, i) => {
        times[i] = initial[i]!
        v.value = String(times[i])
      })
      render()
    },
    'dl-reset',
  )
  const tabs = ([0, 1, 2] as const).map((n, i) =>
    button(
      ['截止前 1 秒', '团队截止', '使用核验'][i] + ' · ' + clock(moments[i]!),
      () => {
        slot = n
        showLedger(read(key, times, slot))
      },
      'dl-when',
    ),
  )
  const group = box('dl-samples', ...tabs)
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', '核账时点')
  function showLedger(review: Snapshot) {
    tabs.forEach((b, i) => b.setAttribute('aria-pressed', String(slot === i)))
    accounts.replaceChildren(...review.ledger.map(row => item(row, review.at)))
    ledger.replaceChildren(el('span', 'dl-label', clock(review.at) + ' 账本 · 每岗两次交接'), accounts)
  }
  function render() {
    pick.hidden = key !== 'grid'
    const review = read(key, times, slot)
    status.replaceChildren(verdict(review), stops(review))
    showLedger(review)
  }
  const container = box(
    'dl-review',
    box('dl-top', presets, reset),
    pick,
    status,
    box('dl-section', el('h4', '', '逐岗核账'), group),
    ledger,
    paragraph(
      '答卷和独立计量必须都到齐。每岗含工具与结论两步，待核占用单列，重复回执不重复扣减。同题比较没有签署权。',
    ),
    details(
      '为什么只差一秒，组合现金就变了？',
      paragraph(
        '研究与独立反证最晚在 15:47:58 都完成，经理再用整整 1 秒复核，才来得及在 15:48:00 前封存。晚一秒收到任何必要凭据，经理就赶不上。',
      ),
      paragraph(
        '在自选情景中，经理预先选择全现金。B 队占 30% 预算。采用新版后，主组合风控后现金为 77.80%。沿用合格旧版时为 72.70%。A、C 的目标及上限保持不变。',
      ),
      paragraph(
        '四项各设四种到达情况，共 256 种排列。只有 1 种来得及签署，15 种正好踩线，65 种更晚，175 种缺凭据。这里逐项枚举，不能据此推断真实速度或成功率。',
      ),
    ),
    paragraph(
      'B-SIX 六条虚构资料 · 仅在本机切换演练结果。没有查询云端模型、调用个人额度、修改账户或发出委托。',
    ),
  )
  render()
  root.replaceChildren(container)
  return () => root.replaceChildren()
}
