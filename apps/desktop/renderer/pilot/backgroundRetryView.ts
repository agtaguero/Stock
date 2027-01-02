import { clock } from './backgroundLedger'
import { methods, type Selection } from './backgroundOrder'
import { paintRows } from './backgroundPairView'
import { earliest, histories, modes, previous, retry, type History, type Mode } from './backgroundRetry'
import { box, button, choice, el, paragraph } from './quarterElements'

const outcomes = {
  once: '临时拒收一次',
  twice: '临时拒收两次',
  limit: '临时拒收三次',
  unknown: '连接中断',
  accepted: '仅受理',
  proof: '仅有送达证明',
  conflict: '拒收后又见证明',
}
const situations = {
  closed: '关窗继续',
  window: '仅开窗时',
  offline: '断网',
  pending: '重连未同步',
  synced: '重连已同步',
  restart: '重启未许可',
  renew: '重启后重新许可',
  refollow: '取消后重订',
  copy: '恢复备份',
  expiry: '许可此秒到期',
}
const why = {
  closed: '关窗后仍有邮件许可。',
  window: '窗口已关闭，只允许开窗时交接。',
  offline: '已经断网。',
  pending: '重连后还没同步最新状态。',
  synced: '重连并核对了当前状态。',
  restart: '新进程没有邮件许可。',
  renew: '接管后重新许可了邮件。',
  refollow: '新订阅不补发之前的提醒。',
  copy: '恢复副本只保留历史，旧许可已经移除。',
  expiry: '投递许可在本秒已经失效。',
}
const stopped = {
  limit: '三次交接已用完。',
  unknown: '结果未知，重试可能导致两封都送达。',
  accepted: '服务已受理，还没有送达证明。',
  proof: '收到送达证明，缺少同一次受理记录。',
  conflict: '拒收和送达证明冲突，需要人工核对。',
}
const via = { phone: '仅手机', email: '仅邮件', both: '两路取早' }
const note = (text: string) => paragraph(text, 'bg-note')
const cap = (text: string) => el('span', 'bg-eyebrow', text)

export function retryPanel(message: HTMLElement, controls: HTMLElement, result: HTMLElement) {
  let history: History = 'once'
  let mode: Mode = 'closed'
  let method: Selection = 'email'
  let tick = 10
  message.textContent = '手机已经收到，邮件还要重试吗？改动检查时刻，核对同一条模拟委托的两路提醒。'
  const events = choice(
    '邮件已有记录',
    histories,
    history,
    k => outcomes[k],
    v => {
      history = v
      draw()
    },
  )
  const permission = choice(
    '重试时的环境',
    modes,
    mode,
    k => situations[k],
    v => {
      mode = v
      draw()
    },
  )
  const selection = choice(
    '延迟对照依据',
    methods,
    method,
    k => via[k],
    v => {
      method = v
      draw()
    },
  )
  const stamp = el('strong')
  const range = el('input', 'retry-clock')
  range.type = 'range'
  range.max = '963'
  range.step = '1'
  range.setAttribute('aria-label', '检查邮件重试的时刻')
  range.addEventListener('input', () => {
    tick = Number(range.value)
    draw()
  })
  const back = button('早一秒', () => {
    tick--
    draw()
  })
  const next = button('晚一秒', () => {
    tick++
    draw()
  })
  const jump = button('最早重试', () => {
    tick = retry(history, mode, tick).after ?? tick
    draw()
  })
  const hint = note('')
  const quick = (s: number) =>
    button('第 ' + s + ' 秒', () => {
      tick = s
      history = 'once'
      mode = 'closed'
      method = 'email'
      events.querySelector('select')!.value = history
      permission.querySelector('select')!.value = mode
      selection.querySelector('select')!.value = method
      draw()
    })
  controls.append(
    events,
    permission,
    box(
      'bg-wide',
      box('sec-control', cap('检查重试'), stamp),
      range,
      box('pair-advance', back, jump, next),
      hint,
    ),
    box(
      'bg-wide',
      selection,
      note('重置为一次临时拒收，比较起算与报价同秒、送达已过期两种情况。'),
      box('pair-track', quick(10), quick(11), quick(955), quick(956)),
    ),
    box(
      'bg-wide',
      note(
        'B-TEST 1.0 · 2025-12-30 上海时间。模拟委托 09:30 生效。第 960 秒首笔成交使原提醒失效。每次改动都是从所选记录重新试算，不会发送通知。',
      ),
    ),
  )
  const verdict = el('h4', 'bg-time')
  const cards = box('bg-twins')
  cards.classList.add('qr-retry-cards')
  const reason = note('')
  const title = el('b')
  const table = box('pair-table')
  const tail = note('')
  result.replaceChildren(
    verdict,
    cards,
    reason,
    box(
      'pair-title',
      title,
      note('假设重试获准后当秒受理，4 秒后送达，5 秒后获证。需已获证且等满所选时长。'),
    ),
    table,
    tail,
  )
  function draw() {
    const min = earliest(history, mode)
    tick = Math.min(963, Math.max(min, tick))
    const view = retry(history, mode, tick)
    const { after, allowed, expired, count, sent, delivered, known, usable } = view
    const last = previous[history]
    const rejection = last.length
      ? '拒收时刻 ' + last.map(clock).join('、') + '。'
      : '首封结果在 09:30:03 记录。'
    hint.textContent = rejection + '首次临时拒收至少等 5 秒，再次拒收至少等 30 秒。最多交接三次。'
    range.min = String(min)
    range.value = String(tick)
    stamp.textContent = clock(tick) + ' · 第 ' + tick + ' 秒'
    range.setAttribute('aria-valuetext', stamp.textContent)
    back.disabled = tick === min
    next.disabled = tick === 963
    jump.disabled = after === null
    const extra =
      history === 'once' || history === 'twice'
        ? after !== null && tick < after
          ? '重试间隔还差 ' + (after - tick) + ' 秒。'
          : '已等满重试间隔。'
        : stopped[history]
    verdict.textContent = sent ? '仅重试邮件 · 第 ' + count + ' 次交接' : '这次不重试'
    const phone = box(
      'bg-card',
      cap('手机 · 1 次'),
      el('b', 'bg-state', '已送达，不重复'),
      note('送达 09:30:01'),
      note('获证 09:30:02'),
    )
    phone.dataset.ok = 'true'
    const email = box(
      'bg-card',
      cap('邮件 · ' + count + ' 次'),
      el('b', 'bg-state', sent ? (usable ? '按时送达' : '迟到，只记历史') : outcomes[history]),
      note(delivered === null ? '没有新增交接' : '送达 ' + clock(delivered)),
      note(known === null ? '未确认送达' : '获证 ' + clock(known)),
    )
    email.dataset.ok = String(usable)
    cards.replaceChildren(phone, email)
    reason.textContent =
      (expired ? '原委托提醒已过期。' : '') +
      extra +
      why[mode] +
      (sent && !usable
        ? '邮件送达时已有成交，不能再由它起算。'
        : sent
          ? '同秒重复检查仍只增加一次交接。'
          : !allowed
            ? '当前环境不允许交接。'
            : '')
    title.textContent = via[method] + ' · 回看到 09:55 撤销'
    const rows = view.candidates(method)
    const late = method === 'email' && sent && !usable
    paintRows(table, rows, late ? '已迟到' : '未证实')
    const first = rows[0]!
    const explain =
      first.start === null
        ? late
          ? '邮件送达已证实，但不能用于原提醒的延迟对照。'
          : '所选渠道缺少有效送达依据。'
        : '等 1 分钟，按' +
          first.via.map(c => (c === 'phone' ? '手机' : '邮件')).join('和') +
          '起算。' +
          (first.start === 75 || first.start === 311 || first.start === 911
            ? '与 ' + clock(first.start) + ' 的报价同秒，不能选该笔。'
            : '')
    tail.textContent = explain + '候选报价不代表成交，送达也不能证明本人已读。'
  }
  draw()
}
