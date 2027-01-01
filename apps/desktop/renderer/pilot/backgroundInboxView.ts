import { box, button, choice, el, paragraph } from './quarterElements'
import { clock, channels, type Channel } from './backgroundLedger'
import { modes, sides, reading, type Mode, type Side } from './backgroundInbox'

const names = { phone: '手机', email: '邮件' }
const stateNames = {
  empty: '尚无记录',
  withdrawn: '已退订，旧摘要收起',
  expired: '仅保留历史',
  current: '当前版本',
}
const hints: Record<Mode, string> = {
  delayed: '两路先收到更正。旧委托和成交汇总后来才到，只能补历史。',
  normal: '手机正常晚 10 秒，邮件晚 40 秒。后台再等 2 秒和 1 秒才分别获证。',
  simultaneous: '原委托、成交汇总和更正在同一秒收到。按原计划中的先后顺序识别最新项。',
  lateProof: '手机收到原委托后，后台要到 09:31:40 才获证。邮件撤余证明也迟到，邮件没有更正。',
  resubscribe: '邮件 09:55:50 退订，1 秒后重新订阅。新许可不会恢复本轮的旧摘要。手机不变。',
}
const times = [
  -60, -20, 0, 10, 40, 75, 100, 959, 960, 973, 1499, 1500, 1540, 1550, 1551, 1560, 1561, 1570, 1572,
  1580, 1600, 1601, 1620, 1630, 1640, 1641, 5159, 5160,
] as const
export function devicePanel(
  message: HTMLElement,
  controls: HTMLElement,
  result: HTMLElement,
  save?: (name: string, mail: string) => void,
) {
  let mode: Mode = 'delayed'
  let ch: Channel = 'phone'
  let side: Side = 'recipient'
  let now = 1630
  message.textContent =
    '模拟收件人只见已收到的提醒，后台只见取得证明的记录。切换时钟，找出先收到但晚获证的那一条。'
  const moment = el('input')
  moment.type = 'range'
  moment.min = '-60'
  moment.max = '5160'
  moment.step = '1'
  moment.setAttribute('aria-label', '收件回放秒数')
  const clockText = el('b', 'device-when')
  const less = button('前一秒', () => move(now - 1)),
    more = button('后一秒', () => move(now + 1))
  const order = choice(
    '收件情景',
    Object.keys(modes) as Mode[],
    mode,
    k => modes[k],
    value => {
      mode = value
      draw()
    },
  )
  const channel = choice(
    '查看渠道',
    channels,
    ch,
    key => names[key],
    c => {
      ch = c
      draw()
    },
  )
  const vantage = choice(
    '查看时钟',
    Object.keys(sides) as Side[],
    side,
    s => sides[s],
    v => {
      side = v
      draw()
    },
  )
  const skips = choice(
    '跳到关键时刻',
    times,
    1630,
    k => clock(k),
    v => move(v),
  )
  const select = skips.querySelector('select')!
  const dummy = el('option', '', '其他时刻')
  dummy.value = ''
  dummy.disabled = true
  select.prepend(dummy)
  moment.oninput = () => move(moment.valueAsNumber)
  const hint = el('p', 'device-tip')
  controls.append(
    order,
    channel,
    vantage,
    skips,
    box('bg-wide', box('device-steps', less, clockText, more), moment, hint),
  )
  function move(n: number) {
    if (!Number.isSafeInteger(n) || n < -60 || n > 5160) return
    now = n
    draw()
  }
  function draw() {
    less.disabled = now <= -60
    more.disabled = now >= 5160
    select.value = times.some(v => v === now) ? String(now) : ''
    clockText.textContent = clock(now)
    moment.value = String(now)
    moment.setAttribute('aria-valuetext', clock(now))
    hint.textContent = hints[mode]
    result.replaceChildren()
    const r = reading(mode, ch, now, side)
    if (!r) {
      result.append(paragraph('无法核对演练记录，当前内容已隐藏。'))
      return
    }
    const header = box(
      'bg-card',
      el('span', 'bg-eyebrow', names[ch] + ' · ' + sides[side] + ' · ' + clock(now) + ' 上海'),
      el('b', 'bg-state', r.current ? '最新 ' + r.current : stateNames[r.state]),
    )
    header.dataset.ok = String(!!r.current)
    if (r.current) {
      header.append(el('strong', 'device-title', r.title), el('p', 'device-copy', r.body))
      if (save && r.mail) {
        const id = r.current
        header.append(
          button('保存这封测试邮件', () => {
            const latest = reading(mode, ch, now, side)
            if (header.isConnected && latest?.current === id && latest.mail && latest.mail === r.mail)
              save('Stock-TEST-' + id + '.eml', latest.mail)
          }),
          paragraph('仅存本地样例，之后退订也不能收回已保存的文件。', 'bg-eyebrow'),
        )
      }
    } else
      header.append(
        paragraph(
          r.state === 'withdrawn'
            ? '重新订阅只对新一轮生效。旧回执可在历史中核对。'
            : r.state === 'empty'
              ? '这一路还没有可见记录。'
              : '上条消息已过期或被替代，不能退回较早版本。',
          'device-tip',
        ),
      )
    result.append(header)
    result.append(
      el(
        'p',
        'device-tip',
        r.proof
          ? '原委托已获证，可另核等待。其他提醒不改变起点。'
          : '尚无可用的原委托送达凭证。不能用其他提醒或阅读时间替代。',
      ),
    )
    if (r.history.length)
      result.append(el('h4', 'device-title', side === 'recipient' ? '按收件时间倒序' : '按获证时间倒序'))
    for (const v of r.history) {
      const line = box(
        'device-event',
        box('device-label', el('b', '', v.id), el('span', '', r.current === v.id ? '当前' : '历史')),
        el(
          'span',
          'bg-eyebrow',
          '收到 ' + clock(v.got) + ' · ' + (v.known === null ? '尚未获证' : '获证 ' + clock(v.known)),
        ),
      )
      line.dataset.current = String(v.id === r.current)
      result.append(line)
    }
    result.append(
      el(
        'p',
        'bg-eyebrow',
        '上海 2025-12-30 · 全部为演练消息。无法确认本人已读。固定样例中撤余提醒在 09:56:00 更正生效时停止展示。',
      ),
    )
  }
  draw()
}
