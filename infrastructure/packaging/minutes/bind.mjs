import { audit } from './audit.mjs'

function mount(reference) {
  const $ = id => document.getElementById(id)
  const show = (id, text) => {
    $(id).textContent = text
  }
  const el = (tag, text, cls = '') => {
    const n = document.createElement(tag)
    n.textContent = text
    if (cls) n.className = cls
    return n
  }
  const allButtons = [...document.querySelectorAll('[data-example]')]
  const labels = {
    open: '开盘',
    high: '最高',
    low: '最低',
    close: '收盘',
    volume: '股数',
    amount: '成交额',
  }
  const money = n => audit.decimal(n).replace(/\B(?=(\d{3})+\.)/g, ',')
  const fmt = (key, n) => (key === 'volume' ? n.toLocaleString('en-US') : money(n))
  const unit = k => (k === 'volume' ? ' 股' : ' 元')
  const examples = new Map()
  for (const b of allButtons) examples.set(b.dataset.example, b.textContent)
  const positions = new Map()
  const cursor = $('cursor')
  let revision = 0,
    minuteSource = null,
    daySource = null,
    which = null,
    data = null,
    position = 0
  show('m-head', audit.minuteFields.join(','))
  show('d-head', audit.dayFields.join(','))
  function select(i) {
    if (!data) return
    positions.get(position)?.classList.remove('current')
    position = Math.max(0, Math.min(data.slots.length - 1, i))
    positions.get(position)?.classList.add('current')
    const { time, start, bar } = data.slots[position]
    cursor.value = String(position)
    cursor.setAttribute('aria-valuetext', time)
    $('prev').disabled = position === 0
    $('next').disabled = position === data.slots.length - 1
    show('indicator', time)
    const phase = start
      ? '参考段 ' + start + ' 至 ' + time
      : time === '09:30'
        ? '开盘单列'
        : '收盘竞价单列'
    const hint = !bar
      ? start
        ? '缺少记录'
        : '未提供'
      : bar.outside
        ? '成交额待核'
        : !bar.volume
          ? '零成交'
          : bar.closing
            ? '竞价有量，待核'
            : '有成交'
    show(
      'description',
      time + ' · ' + phase + ' · ' + hint + (bar ? ' · 文件第 ' + bar.line + ' 行' : ''),
    )
    $('values').replaceChildren()
    if (bar)
      for (const k of audit.valueKeys) {
        const d = el('div', '')
        d.append(el('small', labels[k]), el('span', fmt(k, bar[k]) + (k === 'amount' ? ' 元' : '')))
        $('values').append(d)
      }
    for (const b of $('jumps').children)
      if (b.dataset.time) b.setAttribute('aria-pressed', String(b.dataset.time === time))
  }
  function drawStrips() {
    const jumps = $('jumps')
    jumps.replaceChildren()
    positions.clear()
    for (const side of ['am', 'pm']) {
      const strip = $(side)
      strip.replaceChildren()
      const from = side === 'am' ? 1 : 121
      for (let i = from; i < from + 120; i++) {
        const { bar, start } = data.slots[i]
        const cls = !bar
          ? start
            ? 'hole'
            : ''
          : bar.outside
            ? 'issue'
            : !bar.volume
              ? 'zero'
              : !start
                ? 'extra'
                : 'ok'
        const n = el('i', '', cls)
        positions.set(i, n)
        strip.append(n)
      }
      strip.onclick = e => {
        const r = strip.getBoundingClientRect()
        const fraction = (e.clientX - r.left) / r.width
        select(from + Math.max(0, Math.min(119, Math.floor(fraction * 120))))
      }
    }
    let focus = -1
    for (const t of ['09:30', '14:58', '14:59', '15:00']) {
      const index = data.slots.findIndex(s => s.time === t)
      const b = el('button', t)
      b.dataset.time = t
      b.onclick = () => select(index)
      jumps.append(b)
    }
    const jump = (label, where) => {
      const indices = data.slots.flatMap((s, i) => (where(s) ? [i] : []))
      if (indices.length) {
        if (focus === -1) focus = indices[0]
        const btn = el('button', label)
        btn.onclick = () => select(indices.find(i => i > position) ?? indices[0])
        jumps.append(btn)
      }
    }
    jump('定位异常', s => s.bar && (s.bar.outside || (s.bar.closing && s.bar.volume)))
    jump('下一处缺行', s => s.start && !s.bar)
    select(focus !== -1 ? focus : data.slots[0].bar ? 0 : 1)
    jump('零成交', s => s.bar?.volume === 0n)
  }
  function compare() {
    const table = $('results')
    const { blocks, daily, variants, records } = data
    const stopped = blocks.length > 0
    table.replaceChildren()
    table.parentElement.hidden = stopped
    $('remove-day').hidden = !daily || Boolean(which)
    const why = $('compare-why')
    why.replaceChildren()
    const diff = $('difference')
    diff.replaceChildren()
    $('status').classList.toggle('warn', stopped)
    if (stopped) {
      show('status', '已暂停整日汇总。' + blocks.join(' '))
      show(
        'result-note',
        daily ? '已读取同股同日的对照，暂不判定六项数值是否相同。' : '暂时只检查分钟记录。',
      )
      if (data.missing.length) {
        const groups = []
        for (const t of data.missing) {
          const [h, m] = t.split(':').map(Number)
          const i = h * 60 + m
          const last = groups.at(-1)
          if (last && last.index === i - 1) {
            last.end = t
            last.index = i
            last.count++
          } else groups.push({ start: t, end: t, index: i, count: 1 })
        }
        why.append(el('h3', '缺少的结束时刻'))
        for (const g of groups.slice(0, 5)) {
          const label = g.start === g.end ? g.start : g.start + ' 至 ' + g.end
          why.append(el('p', label + ' · ' + g.count + ' 个', 'warn'))
        }
        if (groups.length > 5)
          why.append(el('p', '还有 ' + (groups.length - 5) + ' 段，可用「下一处缺行」查看。'))
      }
      for (const r of data.outside.slice(0, 3)) {
        why.append(
          el(
            'p',
            r.time +
              ' · 第 ' +
              r.line +
              ' 行。成交额 ' +
              money(r.amount) +
              ' 元，按量价计算应在 ' +
              money(r.low * r.volume) +
              ' 至 ' +
              money(r.high * r.volume) +
              ' 元之间。',
            'warn',
          ),
        )
      }
      for (const r of records.filter(r => r.closing && r.volume > 0n)) {
        why.append(
          el(
            'p',
            r.time +
              ' · 第 ' +
              r.line +
              ' 行有 ' +
              fmt('volume', r.volume) +
              ' 股，先核对与 15:00 是否重复。',
            'warn',
          ),
        )
      }
      if (!why.childElementCount) why.append(el('p', '检查文件中的交易状态与适用的时段。'))
      show('difference', '用定位按钮找到原记录，核对时段、单位与文件是否完整后再选一次。')
      return
    }
    const hasOpen = variants.length === 2
    const opening = records.find(b => b.time === '09:30')
    const match = variants.filter(v => v.diffs?.length === 0)
    let desc = hasOpen
      ? '09:30 已单列。可并排查看两种汇总。'
      : '文件没有 09:30 的独立记录，只展示一组汇总。'
    if (daily) {
      desc =
        match.length === 2
          ? '两种汇总都与日线六项相同。单凭这份对照无法区分口径。'
          : match.length === 1
            ? '「' + match[0].caption + '」与日线六项数值相同。请再核实原文件的时段口径。'
            : '没有与日线六项都相同的汇总。请查看标出的差异。'
      $('status').classList.toggle('warn', !match.length)
    }
    show('status', desc)
    show(
      'result-note',
      daily
        ? '价格与成交额均为元，数量为股。底色标出和日线不同的数值。'
        : '选同股同日的日线 CSV 可逐项对照。当前只显示汇总，价格与成交额单位为元。',
    )
    const head = table.createTHead().insertRow()
    for (const name of ['项目', ...(daily ? ['日线文件'] : []), ...variants.map(v => v.caption)]) {
      const th = el('th', name)
      th.scope = 'col'
      head.append(th)
    }
    const body = table.createTBody()
    for (const k of audit.valueKeys) {
      const tr = body.insertRow()
      const th = el('th', labels[k])
      th.scope = 'row'
      tr.append(th)
      if (daily) tr.append(el('td', fmt(k, daily[k])))
      for (const v of variants) {
        const changed = v.diffs?.includes(k)
        const td = el('td', fmt(k, v.result[k]), changed ? 'different' : '')
        if (changed) td.setAttribute('aria-label', td.textContent + '，与日线不同')
        tr.append(td)
      }
    }
    if (daily) {
      for (const variant of variants) {
        const list = variant.diffs.map(k => labels[k])
        why.append(
          el(
            'p',
            variant.caption + ' · ' + (list.length ? list.join('、') + '不同' : '六项相同'),
            list.length ? 'warn' : '',
          ),
        )
      }
    } else why.append(el('p', '没有选择日线，未核实汇总值。'))
    if (hasOpen) {
      diff.append(
        el('span', '计入 09:30 会增加 '),
        el('b', fmt('volume', opening.volume) + unit('volume')),
        el('span', '和 '),
        el('b', fmt('amount', opening.amount) + unit('amount')),
        el('span', '。请核实开盘部分是否已包含在下一行。'),
      )
    } else diff.append(el('span', '开盘部分是否已计入第一分钟，需核对文件原始说明。'))
  }
  function reset() {
    revision++
    data = minuteSource = daySource = which = null
    positions.clear()
    $('body').hidden = true
    $('empty').hidden = false
    $('day-button').disabled = true
    $('problem').hidden = true
    for (const k of ['minutes', 'day']) $(k).value = ''
    for (const k of [
      'origin',
      'instrument',
      'date',
      'has',
      'extra',
      'gaps',
      'zeros',
      'status',
      'problem',
      'description',
      'values',
      'indicator',
      'jumps',
      'results',
      'compare-why',
      'result-note',
      'difference',
      'am',
      'pm',
    ])
      $(k).replaceChildren()
    for (const b of allButtons) b.setAttribute('aria-pressed', 'false')
    cursor.value = '0'
    cursor.removeAttribute('aria-valuetext')
  }
  function alertText(message) {
    show('problem', message)
    $('problem').hidden = false
  }
  function render(minutes, day, demo = null) {
    const r = audit.analyse(minutes, day, reference)
    data = r
    minuteSource = minutes
    daySource = day
    which = demo
    $('empty').hidden = true
    $('body').hidden = false
    $('day-button').disabled = Boolean(which)
    for (const b of allButtons) b.setAttribute('aria-pressed', String(which === b.dataset.example))
    show('origin', which ? '虚构练习 · ' + examples.get(which) : '本机文件')
    show('instrument', r.code)
    show(
      'date',
      r.day.slice(0, 4) +
        '-' +
        r.day.slice(4, 6) +
        '-' +
        r.day.slice(6) +
        ' · ' +
        r.records.length +
        ' 行',
    )
    show('has', r.expected - r.missing.length + ' / ' + r.expected)
    show('extra', r.optional.length)
    show('gaps', r.missing.length)
    $('gaps').classList.toggle('warn', Boolean(r.missing.length))
    show('zeros', r.zeros.length)
    drawStrips()
    compare()
  }
  function demo(kind) {
    reset()
    try {
      const { minutes, daily } = audit.example(reference, kind)
      render(minutes, daily, kind)
    } catch (error) {
      reset()
      alertText(error.message)
    }
  }
  async function load(daily) {
    const field = daily ? $('day') : $('minutes')
    const file = field.files?.[0]
    if (!file || (daily && (!minuteSource || which))) return
    const a = daily ? minuteSource : null
    reset()
    const token = revision
    try {
      if (!file.size || file.size > audit.cap) throw Error('请选择 1 字节到 384 KiB 的文件。')
      const bytes = await file.arrayBuffer()
      if (token !== revision) return
      let text
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      } catch {
        throw Error('无法读取，请使用 UTF-8 编码的 CSV。')
      }
      render(daily ? a : text, daily ? text : null)
    } catch (error) {
      if (token !== revision) return
      reset()
      if (a) {
        try {
          render(a, null)
        } catch {
          reset()
        }
      }
      alertText(
        (daily ? '未采用日线，已移除先前的日线对照。' : '未采用分钟文件。') +
          (error instanceof DOMException ? '无法读取此文件。' : error.message),
      )
    }
  }
  function download(daily) {
    const pair = audit.example(reference)
    const bytes = '\uFEFF' + (daily ? pair.daily : pair.minutes).replaceAll('\n', '\r\n')
    const href = URL.createObjectURL(new Blob([bytes], { type: 'text/csv;charset=utf-8' }))
    const a = el('a', '')
    a.download = 'Stock-fictional-' + (daily ? 'daily' : 'minutes') + '.csv'
    a.href = href
    a.click()
    setTimeout(() => URL.revokeObjectURL(href), 1500)
  }
  $('prev').onclick = () => select(position - 1)
  $('next').onclick = () => select(position + 1)
  cursor.oninput = () => select(Number(cursor.value))
  for (const b of allButtons) b.onclick = () => demo(b.dataset.example)
  $('clear').onclick = reset
  $('choose').onclick = () => $('minutes').click()
  $('day-button').onclick = () => $('day').click()
  $('minutes').onchange = () => load(false)
  $('day').onchange = () => load(true)
  $('remove-day').onclick = () => {
    if (!which && minuteSource && daySource) {
      const m = minuteSource
      reset()
      render(m, null)
    }
  }
  $('demo-min').onclick = () => download(false)
  $('demo-day').onclick = () => download(true)
  window.addEventListener('pagehide', reset)
  demo('complete')
}
