import { audit } from './audit.mjs'

function mount() {
  const el = id => document.getElementById(id)
  const names = ['一季度', '二季度', '三季度', '四季度']
  const fields = ['q1', 'q2', 'q3', 'q4']
  const inputs = ['first', 'last', 'issued', ...fields]
  const label = (tag, text, kind = '') => {
    const node = document.createElement(tag)
    node.textContent = text
    if (kind) node.className = kind
    return node
  }
  const message = (id, text = '') => {
    el(id).textContent = text
    el(id).hidden = !text
  }
  const money = (value, signed = false) => {
    const [integer, frac] = audit.show(value, signed).split('.')
    return integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + frac
  }
  const abs = n => (n < 0n ? -n : n)
  let batch = null,
    comparison = null,
    generation = 0

  function cell(point, key, max) {
    const node = label('div', '')
    node.append(label('span', key + ' · 单季', 'sr'))
    if (point.single === null) node.append(label('span', point.problem, 'empty'))
    else {
      const band = label('span', '', 'band')
      band.setAttribute('aria-hidden', 'true')
      const bar = label('i', '', point.single < 0n ? 'neg' : '')
      const pct = max ? Number((abs(point.single) * 50000n) / max) / 1000 : 0
      bar.style.width = pct + '%'
      bar.style.left = (point.single < 0n ? 50 - pct : 50) + '%'
      band.append(bar)
      node.append(label('span', money(point.single), 'price'), band)
    }
    if (point.amount !== null) node.append(label('small', '累计 ' + money(point.amount)))
    if (point.date) {
      const all = point.lines
      const details = all.slice(0, 3).join('、') + (all.length > 3 ? ' 等 ' + all.length + ' 行' : ' 行')
      node.append(label('small', point.date + ' · 第 ' + details, 'line'))
    }
    return node
  }

  function draw(view) {
    const max = [...view.first.points, ...view.last.points].reduce(
      (n, point) => (point.single !== null && abs(point.single) > n ? abs(point.single) : n),
      0n,
    )
    const same = [],
      different = []
    const rows = view.changes.map((delta, i) => {
      const left = view.first.points[i],
        right = view.last.points[i]
      const group = label('section', '', 'grid')
      const heading = label('h3', names[i])
      heading.id = 'period' + i
      heading.append(label('small', i * 3 + 1 + ' 至 ' + (i * 3 + 3) + ' 月'))
      group.setAttribute('aria-labelledby', heading.id)
      const diff = label('div', '', 'delta')
      diff.append(label('span', '单季变化', 'sr'))
      if (delta !== null) {
        const changed = delta !== 0n
        diff.append(label('span', money(delta, true), 'price' + (changed ? ' changed' : '')))
        diff.append(label('small', changed ? '单季有变化' : '单季不变'))
        ;(changed ? different : same).push(names[i])
      } else diff.append(label('span', '无法对比', 'empty'))
      group.append(heading, cell(left, 'A', max), cell(right, 'B', max), diff)
      return group
    })
    el('aThrough').textContent = view.first.before + ' 以前'
    el('bThrough').textContent = view.last.before + ' 以前'
    el('quarters').replaceChildren(...rows)
    el('results').hidden = false
    const compared = same.length + different.length
    const left = view.first.count,
      right = view.last.count
    el('counts').textContent = 'A 可见 ' + left + ' 行 · B 可见 ' + right + ' 行'
    let summary = '暂无可比的单季金额'
    if (compared) {
      summary =
        '可比 ' +
        compared +
        ' 季，' +
        (different.length ? different.join('、') + '有变化' : '单季金额均未改变')
      if (different.length && same.length) summary += '，' + same.join('、') + '不变'
    }
    el('notice').textContent = summary
  }

  function printed() {
    message('issue')
    message('statement')
    fields.forEach((_, i) => message('diff' + (i + 1)))
    if (!batch || !comparison) return
    const values = fields.map(id => el(id).value.trim())
    if (!values.some(Boolean)) return
    if (!el('issued').value) {
      message('issue', '请填写分季表实际公告日。')
      return
    }
    try {
      const checks = audit.checkPrinted(batch, comparison, el('issued').value, values)
      for (const [i, item] of checks.cells.entries()) {
        const id = 'diff' + (i + 1)
        el(id).className = item.delta === 0n ? '' : 'warn'
        message(
          id,
          item.message + (item.delta === null || item.delta === 0n ? '' : ' ' + money(item.delta, true)),
        )
      }
      message('statement', '四季中可核对 ' + checks.compared + ' 季，' + checks.matched + ' 季相同。')
    } catch (error) {
      message('issue', error.message)
    }
  }

  function refresh() {
    el('results').hidden = true
    el('aThrough').textContent = el('bThrough').textContent = ''
    el('quarters').replaceChildren()
    el('counts').textContent = ''
    comparison = null
    for (const id of ['issued', ...fields]) el(id).disabled = true
    printed()
    message('hint')
    if (!batch) {
      el('notice').textContent = '选取一份中文利润表摘录，或载入虚构示例。'
      return
    }
    if (!el('first').value || !el('last').value) {
      el('notice').textContent = '先填写两个截止日。要计入一份公告，请至少选公告次日。'
      return
    }
    try {
      const view = audit.compare(batch, el('first').value, el('last').value)
      if (!el('confirm').checked) {
        el('notice').textContent = '核对报表口径后，勾选上方确认项查看单季结果。'
        return
      }
      comparison = view
      draw(view)
      for (const id of ['issued', ...fields]) el(id).disabled = false
      printed()
    } catch (error) {
      comparison = null
      message('hint', error.message)
      el('notice').textContent = '请先检查所选日期。'
    }
  }

  function reset() {
    ++generation
    batch = null
    el('file').value = ''
    el('basis').textContent = '核对证券、报告年度和合并累计口径后再拆分。'
    el('source').textContent = '未载入摘录'
    el('confirm').checked = false
    el('confirm').disabled = true
    el('checker').open = false
    for (const id of inputs) {
      const input = el(id)
      input.value = ''
      input.disabled = true
      if (input.type === 'date')
        input.max = id === 'issued' ? audit.todayAt() : audit.todayAt(Date.now() + 86400000)
    }
    refresh()
  }

  function load(text, example = false) {
    const parsed = audit.parse(text)
    batch = parsed
    el('basis').textContent = example
      ? '示例按同一只证券、同一年度和可比的合并累计口径拆分。'
      : '我已核对证券、年度与合并累计口径，各期可比。'
    el('source').replaceChildren(
      label('span', example ? '虚构示例' : '本机摘录', 'tag'),
      parsed.symbol + ' · ' + parsed.year + ' 年 · ' + parsed.records.length + ' 行',
    )
    for (const id of ['first', 'last', 'confirm']) el(id).disabled = false
    if (example) {
      el('first').value = '2025-04-26'
      el('last').value = '2025-04-27'
      el('issued').value = '2025-04-26'
      ;['-100000', '600000', '-200000', '500000'].forEach((v, i) => {
        el(fields[i]).value = v
      })
      el('confirm').checked = true
    }
    refresh()
  }

  function demo() {
    reset()
    load(audit.example(), true)
  }

  el('open').onclick = () => el('file').click()
  el('file').onchange = async () => {
    const file = el('file').files[0]
    if (!file) return
    reset()
    const token = generation
    el('notice').textContent = '正在读取本机摘录…'
    try {
      if (file.size > audit.cap) throw Error('文件超过 384 KiB。请先按证券与报告年度拆分。')
      const bytes = await file.arrayBuffer()
      if (token !== generation) return
      let text
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      } catch {
        throw Error('文件须为 UTF-8 编码的 CSV。')
      }
      load(text)
    } catch (error) {
      if (token !== generation) return
      reset()
      message('hint', error instanceof DOMException ? '无法读取文件，请重新选取。' : error.message)
    }
  }
  el('save').onclick = () => {
    const url = URL.createObjectURL(new Blob([audit.example()], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = '13-fictional-quarters.csv'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 5000)
  }
  el('demo').onclick = demo
  el('reset').onclick = reset
  el('confirm').onchange = refresh
  for (const id of ['first', 'last']) el(id).oninput = refresh
  for (const id of ['issued', ...fields]) el(id).oninput = printed
  demo()
}
