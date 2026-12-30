import { audit } from './audit.mjs'

function mount(reference) {
  const el = id => document.getElementById(id)
  const node = (tag, text = '', cls = '') => {
    const n = document.createElement(tag)
    n.className = cls
    n.textContent = text
    return n
  }
  const money = (value, places = 2) => {
    if (value == null) return '—'
    const scale = 10n ** BigInt(places)
    const raw = value < 0n ? -value : value
    const main = (raw / scale).toLocaleString('zh-CN')
    const fraction = places ? '.' + String(raw % scale).padStart(places, '0') : ''
    return (value < 0n ? '−' : '') + main + fraction
  }
  const names = {
    open: '开盘',
    high: '最高',
    low: '最低',
    close: '收盘',
    volume: '成交量',
    amount: '成交额',
  }
  const unit = k => (k === 'volume' ? '股' : '元')
  const fmt = (k, v) => money(v, k === 'volume' ? 0 : 2)
  const mmdd = d => d.slice(4, 6) + '/' + d.slice(6)
  const stamp = d => d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6)
  const labels = {
    equal: '相同',
    different: '有差异',
    tie: '半档待核',
    rounded: '显示精度内',
    incomplete: '缺日',
    noWeek: '待对照',
  }
  const tones = {
    equal: 'good',
    different: 'bad',
    tie: 'hold',
    rounded: 'print',
    incomplete: 'hold',
    noWeek: 'hold',
  }
  const weekdays = ['周一', '周二', '周三', '周四', '周五']
  const fields = audit.valueKeys
  const explain = week => {
    if (!week.result) return '缺 ' + week.missing.length + ' 天'
    if (!week.weekly) return '没有对应周线'
    const n = week.cells.filter(c => c.status === 'equal').length
    if (week.status === 'equal') return n + ' 项相同'
    const mismatch = week.cells.filter(c => c.status === 'different').length
    return mismatch
      ? mismatch + ' 项有差异'
      : n + ' 项相同，' + (week.status === 'tie' ? '金额半档待核' : '金额在舍入范围内')
  }
  let revision = 0,
    activeExample = null
  el('years').textContent = reference.first + '–' + reference.last
  function drop() {
    revision++
    activeExample = null
    for (const part of ['weeks', 'cells', 'days', 'dayValues', 'hold']) el(part).replaceChildren()
    for (const part of [
      'info',
      'alert',
      'actionNote',
      'precision',
      'when',
      'status',
      'coverage',
      'weekCount',
    ])
      el(part).textContent = ''
    el('alert').hidden = el('results').hidden = true
    el('go').disabled = false
  }
  function resetInputs() {
    el('daily').value = el('weekly').value = ''
    el('confirmed').checked = false
  }
  function showForm(yes) {
    el('inputs').hidden = !yes
    el('upload').setAttribute('aria-expanded', String(yes))
    el('upload').textContent = yes ? '收起选择' : '选择本机文件'
  }
  function warn(message) {
    el('alert').hidden = false
    el('alert').textContent = message
    el('info').textContent = ''
  }
  function candle(b, lo, hi) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('viewBox', '0 0 40 58')
    svg.setAttribute('aria-hidden', 'true')
    svg.setAttribute('class', b.close > b.open ? 'rise' : b.close < b.open ? 'fall' : 'flat')
    const y = v => (hi === lo ? 29 : 4 + (Number(hi - v) / Number(hi - lo)) * 50)
    function line(a, z, width) {
      const n = document.createElementNS(svg.namespaceURI, 'line')
      for (const [key, value] of Object.entries({
        x1: 20,
        x2: 20,
        y1: a,
        y2: z,
        stroke: 'currentColor',
        'stroke-width': width,
      }))
        n.setAttribute(key, String(value))
      svg.append(n)
    }
    line(y(b.high), y(b.low), 1.6)
    const first = y(b.open),
      last = y(b.close)
    line(Math.min(first, last), Math.max(Math.max(first, last), Math.min(first, last) + 1.8), 12)
    return svg
  }
  function displayDays(w) {
    const out = el('days'),
      values = el('dayValues')
    out.replaceChildren()
    values.replaceChildren()
    let lo = w.days[0]?.values.low,
      hi = w.days[0]?.values.high
    for (const r of w.days) {
      if (r.values.low < lo) lo = r.values.low
      if (r.values.high > hi) hi = r.values.high
    }
    const changes = w.days.filter(r => r.lastClose !== undefined)
    const notices = []
    if (changes.length)
      notices.push(
        changes
          .map(
            r =>
              mmdd(r.day) +
              ' 文件前收 ' +
              money(r.previous) +
              ' 元，上一开市日收盘 ' +
              money(r.lastClose) +
              ' 元。',
          )
          .join(' ') + ' 请核对除权除息或数据更正，汇总保留原价。',
      )
    if (w.days.some(r => r.afterHours))
      notices.push('本周另有盘后成交。汇总只用 vol 和 amount，请核对周表是否包含盘后成交。')
    el('actionNote').hidden = !notices.length
    el('actionNote').textContent = notices.join(' ')
    function choose(bar, button) {
      for (const k of out.querySelectorAll('button'))
        k.setAttribute('aria-pressed', String(k === button))
      values.replaceChildren(node('strong', mmdd(bar.day) + ' · 第 ' + bar.line + ' 行'))
      for (const field of fields) {
        const r = node('span', names[field])
        r.append(
          node(
            'b',
            fmt(field, bar.values[field]) +
              (field === 'volume' || field === 'amount' ? unit(field) : ''),
          ),
        )
        values.append(r)
      }
    }
    let initial
    for (const [i, key] of w.weekdays.entries()) {
      const row = w.days.find(r => r.day === key)
      const date = mmdd(key)
      if (!row) {
        const absent = w.missing.includes(key)
        const missing = node('div', '', 'day off' + (absent ? ' absent' : ''))
        missing.append(
          node('small', weekdays[i]),
          node('span', absent ? '缺记录' : '休市'),
          node('small', date),
        )
        out.append(missing)
        continue
      }
      const button = node('button', '', 'day')
      button.setAttribute(
        'aria-label',
        weekdays[i] + ' ' + stamp(key) + ' 收盘 ' + money(row.values.close) + ' 元，查看量价',
      )
      button.append(
        node('small', weekdays[i]),
        candle(row.values, lo, hi),
        node('span', money(row.values.close), 'price'),
        node('small', date),
      )
      button.onclick = () => choose(row, button)
      out.append(button)
      if (!initial || row === changes[0]) initial = button
    }
    initial?.click()
    if (!initial) values.textContent = '日线文件没有覆盖这周。'
  }
  function drawTable(w) {
    el('cells').replaceChildren()
    el('precision').hidden = true
    el('hold').hidden = !!w.result
    el('tableArea').hidden = !w.result
    el('compareExplain').hidden = !w.weekly || !w.result
    el('compareTitle').textContent = w.result ? (w.weekly ? '逐项核对' : '日线汇总') : '暂停汇总'
    if (!w.result) {
      const message = '该周缺少 ' + w.missing.map(stamp).join('、') + ' 的记录。'
      el('hold').replaceChildren(
        node('p', message),
        node('p', '开市日没有全部覆盖，暂不计算开高低收和总量。请核对文件日期范围。'),
      )
      return
    }
    for (const [i, k] of fields.entries()) {
      const r = node('tr')
      const heading = node('td', names[k])
      heading.append(node('small', unit(k)))
      const answer = w.cells[i]
      const diff = answer?.delta
      const count = (label, s) => {
        const item = node('td', s, 'numeric')
        item.dataset.label = label
        return item
      }
      const end = node('td')
      const tag = node('span', answer ? labels[answer.status] : '未提供', 'pill')
      if (answer) tag.dataset.tone = tones[answer.status]
      end.append(tag)
      r.append(
        heading,
        count('由日线计算', fmt(k, w.result[k])),
        count('周线文件', fmt(k, answer?.expected)),
        count('差额', (diff > 0n ? '+' : '') + fmt(k, diff)),
        end,
      )
      el('cells').append(r)
    }
    if (!w.weekly) {
      el('precision').textContent = '已按开市日合成。没有同周的周线文件值，无法进行独立对照。'
      el('precision').dataset.tone = 'hold'
      el('precision').hidden = false
    } else if (w.weekly.step !== null) {
      const { step, amountText } = w.weekly
      const cell = w.cells.at(-1)
      const half = money(step * 5n, 3).replace(/0$/, '')
      const text = {
        rounded: '落在显示精度内，未确认精确相等。',
        different: '超过半档，需核对原始金额和单位。',
        tie: '正好在半档边界，需查看原始金额及舍入规则。',
      }[cell.status]
      el('precision').textContent =
        '周表第 ' +
        w.weekly.line +
        ' 行的成交额写作 ' +
        amountText +
        ' 千元。末位代表 ' +
        money(step) +
        ' 元，半档为 ' +
        half +
        ' 元。差额绝对值为 ' +
        money(cell.delta < 0n ? -cell.delta : cell.delta) +
        ' 元，' +
        text
      el('precision').hidden = false
      el('precision').dataset.tone = tones[cell.status]
    }
  }
  function select(w, button) {
    for (const item of el('weeks').children) item.setAttribute('aria-pressed', String(item === button))
    el('when').textContent =
      stamp(w.expected[0]) +
      ' 至 ' +
      (w.expected[0].slice(0, 4) === w.last.slice(0, 4) ? mmdd(w.last) : stamp(w.last))
    el('coverage').textContent = w.days.length + ' / ' + w.expected.length + ' 个开市日'
    el('status').textContent = explain(w)
    el('status').dataset.tone = tones[w.status]
    displayDays(w)
    drawTable(w)
    showSelectedWeek()
  }
  function render(pair, example) {
    const result = audit.analyse(pair.daily, pair.weekly, reference)
    if (example) activeExample = { ...pair }
    el('downloads').hidden = !example
    el('info').textContent =
      (example ? '虚构示例' : '本机文件') +
      '　' +
      result.code +
      '　·　' +
      result.days +
      ' 条日线　·　' +
      result.referenceWeeks +
      ' 条周线　·　' +
      result.weeks.filter(w => w.cells.length).length +
      ' 周可对照'
    if (result.weeks.some(w => w.weekly && !w.weekly.tagged))
      el('info').textContent += '　·　周表未标周期，请回看来源。'
    el('weekCount').textContent = result.weeks.length + ' 周'
    el('results').hidden = false
    const chosen = example
      ? result.weeks.find(w => w.last === '20251226')
      : (result.weeks.find(w => w.status === 'different' || w.status === 'tie') ??
        result.weeks.find(w => w.cells.length))
    let selected
    for (const w of result.weeks) {
      const li = node('button', '', 'selectWeek')
      const headline = node('div', '', 'split')
      headline.append(
        node('strong', stamp(w.last)),
        node('small', w.days.length + '/' + w.expected.length + ' 天'),
      )
      const bars = node('div', '', 'bars')
      bars.setAttribute('aria-hidden', 'true')
      for (const k of w.weekdays)
        bars.append(
          node('i', '', w.missing.includes(k) ? 'missing' : w.expected.includes(k) ? '' : 'closed'),
        )
      const label = node('span', explain(w), 'summary')
      li.append(headline, bars, label)
      li.onclick = () => select(w, li)
      el('weeks').append(li)
      if (chosen === w) selected = li
    }
    selected ??= el('weeks').firstElementChild
    selected.click()
    showSelectedWeek()
  }
  function showSelectedWeek() {
    const area = el('weeks')
    const active = area.querySelector('[aria-pressed=true]')
    if (!active || el('results').hidden) return
    const item = active.getBoundingClientRect(),
      box = area.getBoundingClientRect()
    if (item.left < box.left || item.right > box.right)
      area.scrollLeft += item.left - box.left - (box.width - item.width) / 2
    if (item.top < box.top || item.bottom > box.bottom)
      area.scrollTop += item.top - box.top - (box.height - item.height) / 2
  }
  new ResizeObserver(showSelectedWeek).observe(el('weeks'))
  function loadDemo() {
    drop()
    resetInputs()
    showForm(false)
    try {
      render(audit.example(el('demo').value), true)
    } catch (e) {
      drop()
      warn(e.message)
    }
  }
  function save(which) {
    if (!activeExample) return
    const a = node('a')
    const url = URL.createObjectURL(new Blob([activeExample[which]], { type: 'text/csv;charset=utf-8' }))
    a.href = url
    a.download = (which === 'daily' ? '11' : '12') + '-fictional-' + which + '.csv'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 5000)
  }
  async function read(file) {
    if (!file || !file.size || file.size > audit.cap) throw Error('请选择非空文件，每份最多 384 KiB。')
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
    } catch {
      throw Error('无法读取 UTF-8 文件，请检查编码和文件权限。')
    }
  }
  el('go').onclick = async () => {
    drop()
    const id = revision
    const d = el('daily').files[0],
      w = el('weekly').files[0]
    if (!d) return warn('请先选择一份日线文件。')
    if (!el('confirmed').checked) return warn('请先确认复权和量额单位。无法确认时请暂停核对。')
    el('go').disabled = true
    el('info').textContent = '正在本机核对…'
    try {
      const [daily, weekly] = await Promise.all([read(d), w ? read(w) : null])
      if (id === revision) render({ daily, weekly }, false)
    } catch (e) {
      if (id === revision) {
        drop()
        warn(e.message)
      }
    } finally {
      if (id === revision) el('go').disabled = false
    }
  }
  for (const id of ['daily', 'weekly'])
    el(id).onchange = () => {
      drop()
      el('confirmed').checked = false
      el('info').textContent = '文件尚未读取。请核对勾选项，再点击「核对文件」。'
    }
  el('confirmed').onchange = () => {
    drop()
    el('info').textContent = '再次点击「核对文件」可按当前选择重新检查。'
  }
  el('upload').onclick = () => {
    const open = el('inputs').hidden
    showForm(open)
    if (open) el('daily').focus()
  }
  el('clear').onclick = () => {
    drop()
    resetInputs()
    el('info').textContent = '本页已清空。可以重新载入示例或选择本机文件。'
  }
  el('downloadDay').onclick = () => save('daily')
  el('downloadWeek').onclick = () => save('weekly')
  el('use').onclick = loadDemo
  el('demo').onchange = loadDemo
  document.querySelector('a[href="#rules"]').onclick = () => {
    el('rules').open = true
  }
  loadDemo()
}
