import { box, button, choice, el, paragraph } from './quarterElements'
import { retryPanel } from './backgroundRetryView'
import { pairPanel } from './backgroundPairView'
import { secondsPanel } from './backgroundSecondsView'
import { devicePanel } from './backgroundInboxView'
import { orderPanel } from './backgroundOrderView'
import {
  boundaries,
  channels,
  clock,
  decide,
  evidence,
  formats,
  grants,
  links,
  periods,
  plans,
  proofTimes,
  reconnect,
  restart,
  sections,
  summary,
  thresholds,
  type Boundary,
  type Channel,
  type Context,
  type Decision,
  type Delay,
  type Plan,
  type PreviewFormat,
  type ProofTime,
} from './backgroundLedger'

const labels = {
  ordinary: '关窗',
  late: '断网补齐',
  correction: '更正',
  report: '报告',
  restart: '重启',
  order: '委托全程',
  inbox: '收件顺序',
  seconds: '送达还是获证',
  pair: '回执配对',
  retry: '邮件重试',
}
const permissions = { off: '无投递许可', window: '仅开窗时', continue: '关窗后继续' }
const network = { ready: '持续在线', offline: '已断网', pending: '重连未同步', resynced: '重连已同步' }
const who = { phone: '手机', email: '邮件' }
const reasons: Record<Decision, string> = {
  off: '订阅已开，未单独允许本渠道投递。',
  hidden: '窗口已关闭，本渠道只允许开窗时投递。',
  offline: '网络已断开。重连后还要先同步最终状态。',
  sync: '重连后尚未同步，先核对更正和过期记录。',
  identity: '完整邮件需要在准备和交接时分别核验身份。',
  detail: '关窗时不交接完整邮件，简报另看各自许可。',
  sent: '仅在测试库写下一次尝试。再次检查不会重复交接。',
}
const facts = {
  none: '还没有记录',
  queued: '已排队',
  unknown: '交接结果未知',
  accepted: '对端已受理',
  confirmed: '已证实送达',
}
const checkpoint = {
  expired: '已过期，仅保留历史',
  old: '已有更新，不再交接',
  noParent: '未确认收到上一版，不交接更正',
  hand: '本次交接给两路',
}
const timer = (n: number) =>
  n < 60 ? n + ' 秒' : Math.floor(n / 60) + ' 分 ' + String(n % 60).padStart(2, '0') + ' 秒'
const describe = (p: Plan) => (p === 'M9' ? '1 月 14 日 · M9' : '1 月 15 日 · M10')
const text = (s: string) => paragraph(s, 'bg-note')
const lead = (top: string, label: string, note: string, positive: boolean) => {
  const card = box('bg-card', el('span', 'bg-eyebrow', top), el('b', 'bg-state', label), text(note))
  card.dataset.ok = String(positive)
  return card
}
const card = (ch: string, reason: Decision) =>
  lead(ch, reason === 'sent' ? '可交接' : '不交接', reasons[reason], reason === 'sent')

export function mountBackground(host: HTMLElement, save?: (name: string, data: string) => void) {
  let section: (typeof sections)[number] = 'ordinary'
  let plan: Plan = 'M9'
  const settings: Context = { visible: false, phone: 'continue', email: 'window', link: 'ready' }
  let delay: Delay = 1500
  let time: ProofTime = 60
  let point: Boundary = 3
  let channel: Channel = 'phone'
  let period: (typeof periods)[number] = 'first'
  let format: PreviewFormat = 'detail'
  let verified = true
  const root = box('bg-root')
  const nav = box('bg-nav')
  nav.setAttribute('role', 'group')
  nav.setAttribute('aria-label', '通知检查场景')
  const message = el('p', 'bg-lead')
  const controls = box('bg-fields')
  const result = box('bg-result')
  result.setAttribute('role', 'status')
  result.setAttribute('aria-atomic', 'true')
  const info = el(
    'p',
    'bg-footer',
    '独立演练，每次切换从头计算。全部许可、日期和收件端都是虚构的。不会改变实际订阅。',
  )
  const left = box('bg-controls', message, controls)
  root.append(nav, box('bg-grid', left, result), info)
  host.replaceChildren(root)

  const windowChoice = () =>
    choice(
      '窗口状态',
      ['closed', 'open'] as const,
      settings.visible ? 'open' : 'closed',
      k => (k === 'open' ? '窗口打开' : '关窗，后台运行'),
      v => {
        settings.visible = v === 'open'
        render()
      },
    )
  const planChoice = () =>
    choice('计划日期', plans, plan, describe, v => {
      plan = v
      render()
    })
  const grantChoice = (ch: Channel) =>
    choice(
      who[ch] + '许可',
      grants,
      settings[ch],
      v => permissions[v],
      v => {
        settings[ch] = v
        render()
      },
    )
  const linkChoice = () =>
    choice(
      '网络状态',
      links,
      settings.link,
      v => network[v],
      v => {
        settings.link = v
        render()
      },
    )
  const row = (value: string, name: string, note: string, ok = false) => {
    const item = box(
      'bg-event',
      el('span', 'bg-at', value),
      box('bg-desc', el('b', '', name), text(note)),
    )
    item.dataset.ok = String(ok)
    return item
  }
  function render() {
    result.replaceChildren()
    if (section === 'ordinary') {
      const items = channels.map(ch => decide(settings, ch))
      result.append(
        el('h4', 'bg-time', plan + '.1　09:30:10　·　' + (plan === 'M9' ? '模拟买入' : '模拟卖出')),
        box('bg-twins', ...channels.map((ch, i) => card(who[ch], items[i]!))),
        text(
          '本次可交接 ' +
            items.filter(t => t === 'sent').length +
            ' 路，证实送达 0 路。对端受理、设备送达与本人阅读要分开核对。',
        ),
      )
    } else if (section === 'late') {
      const events = reconnect(plan, delay)
      const sent = events.find(item => item.reason === 'hand')
      result.append(
        el(
          'h4',
          'bg-time',
          clock(delay) + '　·　' + (sent ? '只交接 ' + sent.message : '没有可交接版本'),
        ),
      )
      for (const e of events)
        result.append(
          row(
            clock(e.start),
            e.message + '　' + e.name,
            '晚 ' + timer(e.delay) + ' 获知。' + checkpoint[e.reason] + '。',
            e.reason === 'hand',
          ),
        )
      result.append(
        text('先把已知版本整批写入，再检查有效期。列表按原事件时刻排列。仅推进本机时钟不会放行旧提醒。'),
      )
    } else if (section === 'correction') {
      result.append(el('h4', 'bg-time', clock(1500 + time) + '　·　' + plan + '.2 的送达凭证'))
      for (const ch of channels) {
        const r = evidence(ch, time)
        const status =
          r.correction === 'later'
            ? '更正尚未公布。'
            : r.correction === 'handed'
              ? '已交接更正。'
              : '未交接更正。'
        const known =
          r.known === null
            ? '当时没有送达证明。'
            : clock(1500 + r.delivered!) + ' 送达，' + clock(1500 + r.known) + ' 才获知。'
        result.append(row(who[ch], facts[r.state], known + status, r.correction === 'handed'))
      }
      result.append(
        text(
          time < 60
            ? '更正将在 09:56:00 公布，届时只看已取得的证明。'
            : time === 60
              ? '已冻结 ' + plan + '.3 的接收范围。邮件仍只有受理记录。'
              : '邮件凭证晚到 1 秒。历史已修正，不能把次序倒过来补发更正。',
        ),
      )
    } else if (section === 'report') {
      const when = { first: '1 月 14 日日报', second: '1 月 15 日日报', week: '1 月 11 日至 17 日周报' }
      const what = { phone: '手机简讯', brief: '邮件摘要', detail: '完整邮件' }
      result.append(
        el('h4', 'bg-time', when[period]),
        card(what[format], summary(settings, format, verified)),
        text(
          '报告期开始前已选择该格式。报告与单笔提醒分开授权，交接前若网络、窗口或本渠道许可发生变化，需要重新准备。',
        ),
      )
    } else {
      const snap = restart(point)
      const next = snap.first ? '允许首次交接' : '不新增交接'
      const after = snap.first
        ? '已核对订阅，原来没有交接记录。'
        : '已有交接记录。即使没有回执，也不把未知当失败。'
      result.append(
        el('h4', 'bg-time', 'M9.1　·　' + who[channel] + '　·　' + snap.stage + '退出'),
        row('刚重启', facts[snap.state], '新进程尚无投递许可，不会交接。'),
        row('重新核对', next, after, snap.first),
        text(
          '假设在 09:30:10 显式接管、开窗、按渠道重新许可并同步。恢复备份还须重新订阅，旧任务只保留历史。',
        ),
      )
    }
  }
  const tabs = sections.map(k =>
    button(
      labels[k],
      () => {
        section = k
        draw()
      },
      'bg-tab',
    ),
  )
  nav.append(...tabs)
  function draw() {
    tabs.forEach((item, i) => item.setAttribute('aria-pressed', String(sections[i] === section)))
    controls.replaceChildren()
    if (section === 'retry') return retryPanel(message, controls, result)
    if (section === 'pair') return pairPanel(message, controls, result)
    if (section === 'seconds') return secondsPanel(message, controls, result)
    if (section === 'inbox') return devicePanel(message, controls, result, save)
    if (section === 'order') return orderPanel(message, controls, result)
    if (section === 'ordinary') {
      message.textContent = '已提前关注 B 队。切换两路许可，查看第一条模拟委托在 10 秒后能否交接。'
      controls.append(windowChoice(), linkChoice(), ...channels.map(grantChoice), planChoice())
    } else if (section === 'late') {
      message.textContent = '从 09:30 一直断网，两路都允许关窗继续。调整首次完整同步的时刻。'
      controls.append(
        planChoice(),
        choice('恢复同步', thresholds, delay, clock, v => {
          delay = v
          render()
        }),
      )
    } else if (section === 'correction') {
      message.textContent = '两路已交接结束通知。把时钟从 09:56:00 拨到下一秒，看邮件的送达证明。'
      controls.append(
        planChoice(),
        choice(
          '核对时刻',
          proofTimes,
          time,
          s => clock(1500 + s),
          v => {
            time = v
            render()
          },
        ),
      )
    } else if (section === 'report') {
      message.textContent = '选择日报或周报。窗口、网络和两路许可沿用「关窗」页的选择。'
      controls.append(
        choice(
          '报告期',
          periods,
          period,
          k => ({ first: '1 月 14 日', second: '1 月 15 日', week: '整周' })[k],
          v => {
            period = v
            render()
          },
        ),
        choice(
          '报告形式',
          formats,
          format,
          k => ({ phone: '手机简讯', brief: '邮件摘要', detail: '完整邮件' })[k],
          v => {
            format = v
            render()
          },
        ),
        windowChoice(),
        linkChoice(),
        ...channels.map(grantChoice),
        choice(
          '完整邮件身份核验',
          ['yes', 'no'] as const,
          verified ? 'yes' : 'no',
          k => (k === 'yes' ? '两次均通过' : '未通过'),
          v => {
            verified = v === 'yes'
            render()
          },
        ),
      )
    } else {
      message.textContent = '在写入测试库前后分别终止工作进程。观察下一次启动会继承哪些记录。'
      controls.append(
        choice(
          '测试渠道',
          channels,
          channel,
          c => who[c],
          v => {
            channel = v
            render()
          },
        ),
        choice(
          '退出时点',
          boundaries,
          point,
          p => restart(p).stage,
          v => {
            point = v
            render()
          },
        ),
      )
    }
    render()
  }
  draw()
  return () => root.remove()
}
