import { box, button, choice, el, paragraph, yen } from './quarterElements'
import { channels, clock, type Channel } from './backgroundLedger'
import { minutes } from './backgroundOrder'
import { compareSeconds, maxExtra, scope, type Scope } from './backgroundSeconds'

const names = { phone: '手机', email: '邮件' }
const titles = { usual: '按时', arrival: '送达晚', proof: '获证晚' }
const hint = (s: string) => paragraph(s, 'bg-note')
const cap = (s: string) => el('span', 'bg-eyebrow', s)

export function secondsPanel(message: HTMLElement, controls: HTMLElement, result: HTMLElement) {
  let channel: Channel = 'phone'
  let use: Scope = 'single'
  let extra = 5
  let selected = 0
  message.textContent = '同一笔 B 队模拟委托，晚在送达和晚在获证，哪种更容易错过报价？'
  const range = el('input')
  range.type = 'range'
  range.min = '0'
  range.step = '1'
  range.setAttribute('aria-label', '额外延迟秒数')
  range.addEventListener('input', () => move(range.valueAsNumber))
  const now = el('b')
  const reset = button('按时', () => move(0))
  const back = button('少 1 秒', () => move(extra - 1))
  const next = button('多 1 秒', () => move(extra + 1))
  const late = button('到撤销', () => move(maxExtra(channel)))
  const limitText = hint('')
  const cut = button('', () => jump('arrival'))
  const proof = button('', () => jump('proof'))
  const jumps = box('sec-jumps', cut, proof)
  const setting = hint('')
  controls.append(
    choice(
      '调整哪一路',
      channels,
      channel,
      k => names[k],
      v => {
        channel = v
        move(extra)
      },
    ),
    choice(
      '比较范围',
      scope,
      use,
      k => (k === 'single' ? '只看这一路' : '两路取早'),
      v => {
        use = v
        draw()
      },
    ),
    box(
      'bg-wide',
      box('sec-control', cap('额外延迟'), now),
      range,
      box('sec-steps', reset, back, next, late),
      setting,
    ),
    box('bg-wide', limitText, jumps),
    box(
      'bg-wide',
      hint(
        'B-TEST 1.0 · 2025-12-30 上海时间。09:30:00 生效，限买 20.50 元，09:55:00 撤销。只比较候选卖一，不推算成交。',
      ),
    ),
  )
  const grid = box('sec-matrix')
  const head = box('sec-line', cap('等候'), cap('按时'), cap('送达晚'), cap('获证晚'))
  const current = el('h4', 'bg-time')
  const detail = box('sec-detail')
  const lineButtons = minutes.map((_, i) => {
    const row = button(
      '',
      () => {
        selected = i
        draw()
      },
      'sec-line',
    )
    return row
  })
  grid.append(head, ...lineButtons)
  result.replaceChildren(
    current,
    grid,
    hint('下划线表示与按时结果不同。点一行核对时刻。金额单位为元。'),
    detail,
    hint(
      '送达后等够指定时间，还要拿到凭证。两路合看取各自起算时间中较早的一个。报价与起点同秒不能用。无合格报价和起算时已失效分列。',
    ),
  )
  function move(n: number) {
    if (!Number.isSafeInteger(n)) return
    extra = Math.min(maxExtra(channel), Math.max(0, n))
    draw()
  }
  function jump(key: 'arrival' | 'proof') {
    const changes = compareSeconds(channel, use, extra).rows[selected]!.changes
    if (changes) move(changes[key])
  }
  function draw() {
    range.max = String(maxExtra(channel))
    range.value = String(extra)
    range.setAttribute('aria-valuetext', extra + ' 秒')
    now.textContent = extra + ' 秒'
    const { rows, zero, backup, backupAt } = compareSeconds(channel, use, extra)
    const { wait, changes, cells, covered } = rows[selected]!
    const other = names[backup]
    const subject = names[channel]
    setting.textContent =
      subject +
      '原定 ' +
      clock(zero) +
      ' 送达且当秒获证。' +
      (use === 'both'
        ? other + '按原定 ' + clock(backupAt) + ' 送达并获证。'
        : '只用' + subject + '这一路。') +
      '获证指后台拿到该路送达凭证，不能证明本人已读。送达晚时两项都推迟，获证晚时只推迟凭证。'
    current.textContent =
      subject + '延迟 ' + extra + ' 秒 · ' + (use === 'both' ? '两路取早' : '只看' + subject)
    limitText.textContent =
      '等 ' +
      wait +
      ' 分钟，' +
      (changes
        ? '跳到候选或状态第一次变化的那一秒。'
        : covered
          ? other + '按时，延迟' + subject + '不影响这一行结果。'
          : '按时也已失效。')
    jumps.hidden = !changes
    if (changes) {
      cut.textContent = '送达晚 ' + changes.arrival + ' 秒'
      proof.textContent = '获证晚 ' + changes.proof + ' 秒'
    }
    rows.forEach((line, i) => {
      const item = lineButtons[i]!
      const first = line.cells[0]!
      const answers = line.cells.map(cell => {
        const text =
          cell.price === null ? (cell.label === '计划已失效' ? '已失效' : '无报价') : yen(cell.price)
        const piece = el('b', 'sec-value', text)
        piece.dataset.changed = String(cell.at !== first.at || cell.label !== first.label)
        return piece
      })
      item.setAttribute('aria-pressed', String(selected === i))
      item.setAttribute(
        'aria-label',
        '等 ' +
          line.wait +
          ' 分钟，' +
          answers.map((a, j) => titles[line.cells[j]!.shift] + ' ' + a.textContent).join('，'),
      )
      item.replaceChildren(el('span', '', line.wait + ' 分'), ...answers)
    })
    const items = cells.map(c => {
      const start = c.start === null ? '无起点' : clock(c.start)
      const via = c.via.length === 2 ? '同秒' : c.via[0] === 'phone' ? '手机' : '邮件'
      const name = titles[c.shift]
      const label =
        c.price !== null && c.at !== null ? clock(c.at) + ' · ' + yen(c.price) + ' 元' : c.label
      const quote = box('sec-control', el('b', '', name), el('strong', '', label))
      const card = box(
        'sec-item',
        quote,
        hint(subject + ' ' + clock(c.delivered) + ' 送达，' + clock(c.known) + ' 获证。'),
        hint(via + ' · ' + start + ' 起算。'),
      )
      card.dataset.delay = c.shift
      return card
    })
    detail.replaceChildren(el('b', '', '等 ' + wait + ' 分钟 · 逐项对照'), ...items)
  }
  draw()
}
