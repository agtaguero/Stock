import examples from '../../../../docs/evidence/p2/cloud-trial.json'
import { el, box, paragraph, button, choice, details, yen } from './quarterElements'
import {
  channels,
  modes,
  reviewTrial,
  readTrial,
  trialFields,
  trialLimit,
  TrialProblem,
} from './cloudTrial'

type TrialFile = ReturnType<typeof readTrial>
type Review = ReturnType<typeof reviewTrial>
type Selected = keyof typeof examples
const titles: Record<Selected, string> = {
  desk: '本机开窗 · 第九天短一格',
  closed: '同机关窗 · 有独立许可',
  server: '独立 Linux · 缺后台许可',
  unverified: '换周 · 变化没有凭据',
  pending: '迟到 · 费用只知一部分',
  gap: '缺日 · 两份记录不连续',
  openai: 'OpenAI API · 独立账单',
  deepseek: 'DeepSeek · 独立账单',
  qwen: '通义千问 · 独立账单',
}
const labels = { stop: '应暂停', incomplete: '待补证', review: '可交人工复核' }
const balance = (n: number | null) =>
  n === null ? '未知' : n === 0 ? '刚好' : n > 0 ? '余 ' + n : '缺 ' + -n
const cell = (title: string, main: string, info: string) =>
  box('tr-cell', el('span', '', title), el('strong', '', main), paragraph(info))
const minBalance = (v: Review, key: 'short' | 'weekly') => {
  const days = v.days.filter(d => d[key] !== null)
  const low = days.sort((a, b) => a[key]! - b[key]!)[0]
  return cell(
    key === 'short' ? '短期最低差额' : '每周最低差额',
    low ? balance(low[key]) : '未知',
    (low ? low.day.day.slice(5) + ' 首次最低' : '无已知记录') +
      (v.days.length > days.length ? ' · 缺 ' + (v.days.length - days.length) + ' 天' : ''),
  )
}
function totals(v: Review, mine: boolean) {
  const t = v.totals
  const header = box(
    'tr-top',
    el('strong', '', labels[t.result]),
    el('span', '', mine ? '本人自记 · 未验真' : '合成记录 · 未调用模型'),
  )
  header.dataset.state = t.result
  const intro = box(
    'tr-status',
    header,
    paragraph(
      channels[v.start.route] +
        ' · ' +
        modes[v.start.mode] +
        ' · ' +
        v.start.grant +
        ' / ' +
        v.start.model +
        ' / ' +
        v.start.tier,
    ),
    paragraph(
      v.start.day +
        ' 至 ' +
        v.end.day +
        ' · ' +
        t.logged +
        ' 天有记录' +
        (t.gaps ? ' · 缺 ' + t.gaps + ' 天' : ''),
    ),
  )
  if (v.stop.length) intro.append(paragraph(v.stop.join('、') + '。', 'tr-warn'))
  if (v.missing.length) intro.append(paragraph(v.missing.join('、') + '。'))
  if (t.result === 'review')
    intro.append(paragraph('本段记录满足示例的复核条件。实际权益、完整账期和下一批岗位仍需另核。'))
  const values = box(
    'tr-grid',
    cell('B 队交付', t.bDone + ' / ' + t.bJobs, '总监 ' + t.dirDone + ' / ' + t.dirJobs),
    cell('请求与工具', t.requests + ' 次请求', t.tools + ' 轮工具续问'),
    cell(
      '最高已知等待',
      t.peak === null ? '未知' : t.peak + ' 秒',
      '失败 ' + t.failed + ' · 超时 ' + t.timeouts + ' · 待核 ' + t.pending,
    ),
    cell(
      '已知新增费用',
      yen(t.knownFen) + ' 元',
      t.unknownFees ? '另有 ' + t.unknownFees + ' 天费用未知' : '所列各日均有数值',
    ),
  )
  if (v.start.route === 'plan')
    values.append(
      minBalance(v, 'short'),
      minBalance(v, 'weekly'),
      cell(
        '有据的周变化',
        t.resets + ' 次',
        v.days
          .filter(d => d.changed)
          .map(d => d.day.day.slice(5))
          .join('、') || '不按周一推算',
      ),
      cell('逐日复核', t.stopDays + ' 天需暂停', t.waitDays + ' 天有待核项'),
    )
  return box('tr-result', intro, values)
}
function daily(v: Review) {
  const grid = box('tr-days')
  grid.setAttribute('role', 'list')
  grid.setAttribute('aria-label', '每日额度与交付')
  for (const item of v.days) {
    const d = item.day
    const state = item.stop.length ? 'stop' : item.missing.length ? 'incomplete' : 'review'
    const msg = [...item.stop, ...item.missing].join('、')
    const name =
      d.day.slice(5) +
      (item.changed ? ' · 有据换周' : '') +
      (msg ? ' · ' + msg : d.bJobs + d.dirJobs ? ' · 有交付' : ' · 无任务')
    const summary = el('summary', '', name)
    const day = el('details', 'tr-day')
    day.dataset.state = state
    day.append(summary)
    if (d.route === 'plan') {
      day.append(paragraph('余额 − 个人预留，单位与当批相同。'))
      for (const [label, left, keep, margin] of [
        ['短期', d.shortLeft, d.shortKeep, item.short],
        ['每周', d.weekLeft, d.weekKeep, item.weekly],
      ] as const)
        day.append(
          paragraph(label + '　' + (left ?? '?') + ' − ' + (keep ?? '?') + '　' + balance(margin)),
        )
      day.append(
        paragraph(
          '周窗口 ' +
            (d.week ?? '?') +
            ' · 变化凭据 ' +
            (d.reset === 1 ? '有' : d.reset === 0 ? '无' : '未知'),
        ),
      )
    }
    day.append(
      paragraph(
        'B 队 ' +
          d.bDone +
          ' / ' +
          d.bJobs +
          ' · 总监 ' +
          d.dirDone +
          ' / ' +
          d.dirJobs +
          ' · 请求 ' +
          d.requests +
          ' · 工具 ' +
          d.tools,
      ),
      paragraph(
        '失败 ' +
          d.failed +
          ' · 超时 ' +
          d.timeouts +
          ' · 待核 ' +
          d.pending +
          ' · 等待 ' +
          (d.peakSec === null ? '未知' : d.peakSec + ' 秒'),
      ),
      paragraph(
        '已知新增费用 ' +
          (d.extraFen === null ? '未知' : yen(d.extraFen) + ' 元') +
          ' · 个人影响 ' +
          (d.personal === null ? '未知' : d.personal ? '有' : '无'),
      ),
    )
    const row = box('tr-row', day)
    row.setAttribute('role', 'listitem')
    grid.append(row)
  }
  return grid
}

const digit = (s: string) => paragraph(s, 'tr-hint')
function guide() {
  return details(
    '如何准备本人的数字表',
    digit(
      '一份表只记一种通道、主机和模式。以同一时区逐日填写，跨度不超过 14 天。仅用临时编号，不写账号、密钥、任务正文、持仓或收件人。下方可复制表头。',
    ),
    el('code', 'tr-head', trialFields),
    digit(
      '日期用 YYYY-MM-DD。通道用 plan（套餐）、openai、deepseek、qwen（各自按量）。设备与模式选 desk 和 open、desk 和 closed、linux 和 unattended。授权、模型和档位分别如 G001、V001、T01，变更就另起一份。',
    ),
    digit(
      '状态 1 为是、0 为否、? 为未知。依次记应用及资格、岗位及目录、资料范围、后台许可。周窗口从 1 递增，只在能说明依据的切换日记 reset 为 1。周一或余额回升不能代替凭据。',
    ),
    digit(
      '短期和每周各填最低余额、个人预留两列。余额已扣除研究用量和仍在途的预占，单位保持一致。未知读数写 ?。按量记录的五项窗口数与 reset 均可填 ?。',
    ),
    digit(
      '先填 B 和总监各自的派发量、交付数，再填请求数、工具续问数、失败数、超时数、待核数。后三类互斥，与两岗交付合计等于派发量。无任务记 0。不重复累计重试。',
    ),
    digit(
      '末三列为最高等待秒数、是否影响个人使用、当天新增费用（分）。未知写 ?。只算一次增量，不把原有固定订阅再扣一次。UTF-8 CSV 限 16 KiB。每批最多 64 行，重复整行只计一次，冲突会拒绝。',
    ),
  )
}

export function mountTrial(host: HTMLElement) {
  let revision = 0
  const root = box('tr-root')
  const file = el('input')
  file.type = 'file'
  file.accept = '.csv,text/csv'
  file.hidden = true
  const message = el('p', 'tr-message')
  message.setAttribute('role', 'status')
  const output = box('tr-output')
  const fields = box('tr-fields')
  const buttonRow = box('tr-actions')
  const pick = button('读取本人数字表', () => file.click())
  const clear = button('清除本表', () => {
    revision++
    file.value = ''
    select.value = 'empty'
    time.replaceChildren()
    output.replaceChildren()
    message.textContent = '已清除记录。选择合成样例或读取本地数字表。'
    pick.focus()
  })
  buttonRow.append(pick, clear)
  const time = box('tr-time')
  const selector = choice(
    '记录来源',
    [...(Object.keys(titles) as Selected[]), 'own', 'empty'] as const,
    'desk',
    v => (v === 'empty' ? '未选记录' : v === 'own' ? '本人自记 · 仅本页' : titles[v]),
    key => {
      if (key === 'own' || key === 'empty') return
      revision++
      file.value = ''
      example(key)
    },
  )
  const select = selector.querySelector('select')!
  select.querySelectorAll('option').forEach(o => (o.disabled = o.value === 'empty' || o.value === 'own'))
  function show(data: TrialFile, own: boolean, through = data.rows.length) {
    function rebuild(index: number) {
      const v = reviewTrial(data, index)
      const n = v.totals
      const cut = v.end.day
      message.textContent =
        (own ? '本人记录' : '合成样例') +
        ' · 截至 ' +
        cut +
        ' · ' +
        labels[n.result] +
        (data.duplicates ? ' · 整表忽略 ' + data.duplicates + ' 条重复' : '')
      output.replaceChildren(
        totals(v, own),
        digit(
          '只检查所选日期及之前的行。可切换日期观察缺口，余额恢复不会消除过去的不足。费用为已知部分。',
        ),
        el('h4', 'tr-title', '每天发生了什么'),
        daily(v),
      )
    }
    const control = choice(
      '记录截止日',
      data.rows.map((_, i) => i + 1),
      through,
      n => data.rows[n - 1].day + ' · 第 ' + n + ' 条',
      rebuild,
    )
    time.replaceChildren(control)
    rebuild(through)
  }
  function example(key: Selected) {
    const data = readTrial(new TextEncoder().encode(examples[key]))
    show(data, false, key === 'desk' ? 9 : data.rows.length)
  }
  file.addEventListener('change', async () => {
    const chosen = file.files?.[0]
    file.value = ''
    if (!chosen) return
    const request = ++revision
    output.replaceChildren()
    time.replaceChildren()
    select.value = 'own'
    message.textContent = '正在本机核对文件…'
    try {
      if (!chosen.size || chosen.size > trialLimit)
        throw new TrialProblem('请选择一份非空、至多 16 KiB 的 CSV。')
      const bytes = new Uint8Array(await chosen.arrayBuffer())
      if (revision !== request) return
      show(readTrial(bytes), true)
    } catch (err) {
      if (revision !== request) return
      message.textContent =
        err instanceof TrialProblem ? err.message : '未能读取数字表，未采用本次记录。'
      select.value = 'empty'
    }
  })
  fields.append(selector, time)
  root.append(
    el('h4', 'tr-title', 'B 队和总监 · 首批试运行'),
    digit('个人预留优先。套餐、按量和各台设备分开。仅核对数字，不登录、不推理、不启用权限。'),
    fields,
    buttonRow,
    file,
    message,
    output,
    guide(),
    digit(
      '检查 7 至 14 天和至少一次有凭据的周变化。没有经过服务商核验。费用、权益和岗位范围需另行复核。',
    ),
  )
  host.replaceChildren(root)
  example('desk')
  return () => {
    revision++
    file.value = ''
    select.value = 'empty'
    time.replaceChildren()
    output.replaceChildren()
    root.remove()
  }
}
