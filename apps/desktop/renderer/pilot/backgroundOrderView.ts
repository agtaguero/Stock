import { box, choice, el, paragraph, yen } from './quarterElements'
import { channels, clock, grants, type Channel, type Grant } from './backgroundLedger'
import {
  emailTimes,
  examples,
  methods,
  minutes,
  moments,
  phoneTimes,
  quote,
  receipts,
  resume,
  type Limit,
  type Mode,
  type Selection,
} from './backgroundOrder'

const labels = {
  both: '正常送达',
  retry: '只重试邮件',
  lost: '委托两路未知',
  late: '手机获证较晚',
  refused: '数量被拒绝',
  custom: '自调获证时刻',
  link: '关窗首次重连',
}
const names = { phone: '手机', email: '邮件', both: '两路合看' }
const permits = { off: '未关注', window: '只开窗时', continue: '关窗后继续' }
const events = {
  'B1-P1': '计划封存 · 尚未委托',
  'B1-R1': '数量被拒绝',
  'B1-O1': '模拟买入委托生效',
  'B1-F2': '两笔部分成交合并',
  'B1-C1': '余量已撤销',
}
const text = (value: string) => paragraph(value, 'bg-note')
const show = (value: number | null) => (value === null ? '—' : clock(value))
function card(top: string, main: string, body: string, ok = false) {
  const item = box('bg-card', el('span', 'bg-eyebrow', top), el('b', 'bg-state', main), text(body))
  item.dataset.ok = String(ok)
  return item
}
function event(at: string, title: string, note: string) {
  return box('bg-event', el('span', 'bg-at', at), box('bg-desc', el('b', '', title), text(note)))
}

export function orderPanel(message: HTMLElement, controls: HTMLElement, result: HTMLElement) {
  let mode: Mode = 'both'
  let method: Selection = 'both'
  let wait: (typeof minutes)[number] = 1
  let phone: (typeof phoneTimes)[number] = 10
  let mail: (typeof emailTimes)[number] = 40
  let cap: Limit = 1400
  let instant: (typeof moments)[number] = 960
  const permission: Record<Channel, Grant> = { phone: 'continue', email: 'continue' }
  const caseChoice = choice(
    '委托情景',
    examples,
    mode,
    k => labels[k],
    v => {
      mode = v
      configure()
    },
  )
  const fields = box('bg-fields')
  caseChoice.classList.add('qr-bg-wide')
  fields.classList.add('qr-bg-wide')
  controls.append(caseChoice, fields)
  message.textContent =
    'B-TEST / 1.0　·　2025-12-30 上海时间。TEST19 为虚构标的，核对手机和邮件的模拟记录。'
  function configure() {
    fields.replaceChildren()
    if (mode === 'link') {
      fields.append(
        choice(
          '模拟数量上限',
          [1400, 1300] as const,
          cap,
          k => (k === 1400 ? '1,400 股' : '1,300 股'),
          v => {
            cap = v
            render()
          },
        ),
        choice('首次重连', moments, instant, clock, v => {
          instant = v
          render()
        }),
        ...channels.map(ch =>
          choice(
            names[ch] + '订阅',
            grants,
            permission[ch],
            k => permits[k],
            v => {
              permission[ch] = v
              render()
            },
          ),
        ),
      )
    } else if (mode !== 'refused') {
      fields.append(
        choice(
          '依据渠道',
          methods,
          method,
          k => names[k],
          v => {
            method = v
            render()
          },
        ),
        choice(
          '送达后等',
          minutes,
          wait,
          n => n + ' 分钟',
          v => {
            wait = v
            render()
          },
        ),
      )
      if (mode === 'custom') {
        const mark = (m: number | 'none') => (m === 'none' ? '未获证' : clock(m))
        fields.append(
          choice('手机获证', phoneTimes, phone, mark, v => {
            phone = v
            render()
          }),
          choice('邮件获证', emailTimes, mail, mark, v => {
            mail = v
            render()
          }),
        )
      }
    }
    render()
  }
  function render() {
    result.replaceChildren()
    if (mode === 'link') {
      const data = resume(cap, instant, permission.phone, permission.email)
      const reason =
        data.stage === null
          ? instant >= 960 && instant < 963
            ? '首笔已成交，原提示失效，第二笔尚未发生。'
            : instant >= 5160
              ? '提醒窗口已结束。'
              : '首次重连前未取得终止版的送达凭证，不能直接发更正。'
          : '按重连时的最后状态核对。只在开窗时允许的渠道当前暂停。'
      result.append(
        el('h4', 'bg-time', clock(instant) + '　·　关窗，后台在线'),
        box(
          'bg-twins',
          ...channels.map(ch => {
            const id = data[ch]
            return card(names[ch], id ?? '不交接', id ? events[id] : permits[permission[ch]], !!id)
          }),
        ),
        text(reason),
        text(
          '模拟计划 1,400 股。09:30:00 核对数量上限。上限不足时整笔拒绝。本项只看重连当时的交接资格，未模拟送达。',
        ),
      )
      return
    }
    const { stamps, deliveries } = receipts(mode, phone, mail)
    if (mode === 'refused') {
      result.append(
        card(
          'B1-R1 · 数量上限 1,300 股',
          '未产生委托',
          '虚构目标 1,400 股超出上限。B1-P1 失效。两路都没有延迟起点。',
        ),
        event('09:29:00', 'B1-P1 · 计划已封存', '预告尚未委托。'),
        event(
          '09:30:00',
          'B1-R1 · 整笔拒绝',
          '手机 ' +
            clock(deliveries[0].at(-1)!.known) +
            '、邮件 ' +
            clock(deliveries[1].at(-1)!.known) +
            ' 获证。没有后续成交或更正。',
        ),
      )
      return
    }
    const value = quote(stamps, method, wait)
    const lead =
      value.via.length === 2
        ? '两路同秒'
        : value.via[0] === 'phone'
          ? '手机先满足'
          : value.via[0] === 'email'
            ? '邮件先满足'
            : '无可用证明'
    const body =
      value.start === null
        ? '计划、受理、成交和更正无法替代原委托送达证明。'
        : '起点 ' +
          show(value.start) +
          '。' +
          (value.price === null
            ? value.start >= 1500
              ? '已到或越过 09:55 截止。'
              : '截止前没有更晚且合格的卖一。'
            : '卖一在 ' + show(value.at) + ' 可见，仅供对照。')
    result.append(
      card(
        names[method] + ' · 等 ' + wait + ' 分钟 · ' + lead,
        value.price === null ? value.label : '候选卖一 ' + yen(value.price) + ' 元',
        body,
        value.price !== null,
      ),
    )
    for (const ch of channels) {
      const s = stamps.find(q => q.channel === ch)
      const title = s
        ? '送达 ' + clock(s.delivered) + ' · 获证 ' + clock(s.known)
        : mode === 'lost'
          ? '结果未知 · 不重试'
          : '仅受理 · 未获证'
      const why = s
        ? '本路起点 ' + clock(Math.max(s.delivered + wait * 60, s.known)) + '。'
        : '本路不启动计时。'
      result.append(
        event(
          names[ch],
          title,
          (mode === 'retry' && ch === 'email' ? '首次临时拒收，09:31:00 单独重试。' : '') + why,
        ),
      )
    }
    const last = deliveries[0].at(-1)!
    result.append(
      el('h4', 'bg-time', '原队模拟记录 · 独立于候选卖一'),
      event(
        '09:29:00',
        'B1-P1 · 尚未委托',
        '目标 1,400 股。09:30:00 通过上限复核，B1-O1 买入委托生效，限价 20.50 元。',
      ),
      event(
        '09:46:03',
        'B1-F2 · 两笔合并',
        '09:46:00 建仓 300 股，3 秒后加仓 400 股。首笔后停发旧提示。',
      ),
      event(
        '09:55:00',
        'B1-C1 · 撤销余量',
        '成交 ' +
          last.filled +
          ' 股，撤销 ' +
          last.cancelled +
          ' 股，待处理 ' +
          last.remaining +
          ' 股。均价 ' +
          yen(last.average_fen) +
          ' 元。',
      ),
      event(
        '09:56:00',
        'B1-C1-R2 · 第 2 版更正',
        '补记原 B1-C1 到期原因。手机 ' +
          clock(last.known) +
          '、邮件 ' +
          clock(deliveries[1].at(-1)!.known) +
          ' 获证。成交与计时不变。',
      ),
      text(
        '两路都给出凭证时先分路算，再取早。上方渠道只改变对照。模拟详情留在本页，锁屏与邮件摘要不列股数和金额。',
      ),
    )
  }
  configure()
}
