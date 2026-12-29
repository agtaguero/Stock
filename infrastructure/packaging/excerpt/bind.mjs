import { fields, parseRows, selectColumn, residual, record, csv } from './filing.mjs'

const get = id => document.getElementById(id)
const el = (tag, content = '', className = '') => {
  const result = document.createElement(tag)
  result.textContent = content
  if (className) result.className = className
  return result
}
const source = get('paste'),
  pick = get('column'),
  review = get('review')
const records = []
const metadata = ['code', 'period', 'announced', 'scope', 'unit']
const example = [
  '五、净利润（净亏损以“－”号填列） 150.00 132.200001',
  '1. 归属于母公司股东的净利润 123.40 105.6',
  '2. 少数股东损益 26.60 26.6',
  '（一）基本每股收益 0.91 0.81',
  '（二）稀释每股收益 0.90 0.80',
].join('\n')
const today = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)
const selected = () => (pick.value ? Number(pick.value) - 1 : -1)
function entry() {
  const all = Object.fromEntries(metadata.map(id => [id, get(id).value]))
  return { ...all, eps: get('eps').checked }
}

function preview(table, selectedColumn) {
  const n = table?.width || 1
  const tr = el('tr')
  tr.append(el('th', '原表科目'))
  for (let i = 0; i < n; i++)
    tr.append(
      el(
        'th',
        table ? '第 ' + (i + 1) + ' 列' + (selectedColumn === i ? ' · 取用' : '') : '等待数据',
        i === selectedColumn ? 'picked' : '',
      ),
    )
  get('head').replaceChildren(tr)
  const rows = fields.map((title, i) => {
    const record = table?.rows.find(r => r.index === i)
    const row = el('tr')
    const head = el('th')
    head.scope = 'row'
    head.append(el('b', i === 1 ? '归母净利润' : title))
    if (record) head.append(el('small', '原文第 ' + record.line + ' 行'))
    row.append(head)
    for (let c = 0; c < n; c++) {
      const value = record?.values[c]
      const cell = el('td', value || (record ? '缺项' : table ? '未摘录' : '—'))
      if (!value) cell.classList.add('missing')
      if (selectedColumn === c) cell.classList.add('picked')
      row.append(cell)
    }
    return row
  })
  get('values').replaceChildren(...rows)
}

function message(text, kind = '') {
  get('result').textContent = text
  get('result').className = 'notice ' + kind
}

function current(table) {
  const next = record(table, selected(), entry(), today())
  if (records.some(({ row }) => row.every((v, i) => v === next[i])))
    throw Error('这条记录已在清单中。请勿重复加入。')
  if (records.length >= 2000) throw Error('清单已满。请先导出并清空。')
  return next
}
function refresh(resetColumn = false) {
  review.disabled = true
  review.checked = false
  get('add').disabled = true
  get('counts').textContent = ''
  const text = source.value
  let table
  if (resetColumn) {
    pick.disabled = true
    pick.replaceChildren(new Option('等待粘贴', ''))
  }
  try {
    if (!text.trim()) {
      preview(null, -1)
      message('粘贴后请对照列标题。本期、上期、更正前后的顺序都可能不同。')
      return
    }
    table = parseRows(text)
    if (resetColumn) {
      pick.replaceChildren(new Option('请选择', ''))
      for (let i = 1; i <= table.width; i++) pick.add(new Option('第 ' + i + ' 列', String(i)))
      pick.disabled = false
      if (table.width === 1) pick.value = '1'
    }
    get('counts').textContent = '已识别 ' + table.rows.length + ' 个科目 · ' + table.width + ' 列'
    preview(table, selected())
    if (selected() < 0) {
      message(
        table.width === 3
          ? '三列数据可能包含影响数或其他列。请按原表指定需要的金额列。'
          : '按原表选定一列，再核对报告期和公告日期。',
      )
      return
    }
    const values = selectColumn(table, selected())
    const row = current(table)
    const gap = residual(values)
    const check =
      row[3] === '母公司累计'
        ? '母公司报表不核验合并等式。'
        : gap === null
          ? '三项利润未齐，保留缺项。'
          : gap === '0'
            ? '三项利润相符。'
            : '净利润减归母及少数股东损益为 ' + gap + ' ' + row[4] + '，请核对舍入和单位。'
    message(
      '第 ' + (selected() + 1) + ' 列，取用 ' + values.filter(Boolean).length + ' 项。' + check,
      gap !== null && gap !== '0' ? 'warn' : 'ok',
    )
    review.disabled = false
  } catch (error) {
    if (!table) preview(null, -1)
    message(error.message, 'warn')
  }
}
const displayDay = day => day.slice(0, 4) + '-' + day.slice(4, 6) + '-' + day.slice(6)
function renderList(text) {
  get('total').textContent = String(records.length)
  get('download').disabled = records.length === 0
  get('live').textContent = text
  const list = records.map(({ row, column }, index) => {
    const line = el('div', '', 'line')
    const button = el('button', '移除', 'text')
    button.setAttribute('aria-label', '移除第 ' + (index + 1) + ' 条')
    button.addEventListener('click', () => {
      records.splice(index, 1)
      renderList('已移除第 ' + (index + 1) + ' 条。')
      refresh()
      const buttons = get('saved').querySelectorAll('button')
      ;(buttons[Math.min(buttons.length - 1, index)] || source).focus()
    })
    const label = el('span', displayDay(row[1]) + '　' + row[3] + ' · 第 ' + column + ' 列')
    const numbers = el('span', '归母 ' + (row[6] ? row[6] + ' ' + row[4] : '缺项'))
    const detail = el('details')
    detail.style.margin = '1px'
    detail.append(el('summary', '查看数值'))
    for (const [i, k] of [5, 6, 7, 9, 10].entries()) {
      detail.append(el('div', fields[i] + '　' + (row[k] ? row[k] + ' ' + row[i < 3 ? 4 : 8] : '缺项')))
    }
    line.append(
      el('b', index + 1 + '　' + row[0]),
      label,
      el('span', '公告 ' + displayDay(row[2])),
      numbers,
      detail,
      button,
    )
    return line
  })
  get('saved').replaceChildren(...list)
}

source.addEventListener('input', () => refresh(true))
for (const key of [...metadata, 'eps', 'column']) get(key).addEventListener('input', () => refresh())
review.addEventListener('change', () => {
  get('add').disabled = !review.checked || review.disabled
})
get('add').addEventListener('click', () => {
  if (!review.checked || review.disabled) return
  try {
    const row = current(parseRows(source.value))
    records.push({ row, column: selected() + 1 })
    const chosen = selected() + 1
    refresh(true)
    renderList(
      '第 ' + chosen + ' 列已加入。要保留另一列，请重新选列并核对两项日期。导出时仅包含清单中的记录。',
    )
    get('saved').scrollTop = get('saved').scrollHeight
    get('list').scrollIntoView({ block: 'nearest' })
  } catch (error) {
    refresh()
    message(error.message, 'warn')
  }
})

function clearEntry() {
  for (const id of [...metadata, 'paste']) get(id).value = ''
  get('eps').checked = false
  refresh(true)
}

const dirty = () => !!(source.value || metadata.some(id => get(id).value) || get('eps').checked)
function reset() {
  records.length = 0
  get('exampleFlag').hidden = true
  clearEntry()
  renderList('加入清单并导出后，回到观潮，按 Ctrl K 搜「归母净利润」，打开本机利润表核对。')
}
get('next').addEventListener('click', () => {
  if (dirty() && !window.confirm('清空当前表格和口径？已加入清单的记录会保留。')) return
  clearEntry()
  get('live').textContent = '请粘贴下一张表。清单已保留 ' + records.length + ' 条。'
  source.focus()
})
get('reset').addEventListener('click', () => {
  if ((records.length || dirty()) && !window.confirm('清空全部内容和待导出清单？清空后无法恢复。'))
    return
  reset()
  source.focus()
})
get('sample').addEventListener('click', () => {
  if (
    (records.length || dirty()) &&
    !window.confirm('载入示例将清空当前输入和清单，避免真实材料与虚构示例混合。继续吗？')
  )
    return
  reset()
  get('exampleFlag').hidden = false
  source.value = example
  get('code').value = '300001.SZ'
  get('period').value = '2024-12-31'
  get('announced').value = '2025-04-29'
  get('scope').value = '合并累计'
  get('unit').value = '万元'
  get('eps').checked = true
  refresh(true)
  get('live').textContent = '虚构示例，练习时选择第 2 列。切换到自己的材料前，请全部清空。'
  pick.focus()
})
get('download').addEventListener('click', () => {
  if (!records.length) return
  const url = URL.createObjectURL(
    new Blob([csv(records.map(item => item.row))], { type: 'text/csv;charset=utf-8' }),
  )
  const anchor = el('a')
  anchor.href = url
  anchor.download = 'Stock-disclosures-' + records.length + '.csv'
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
  get('live').textContent =
    '已请求导出 ' + records.length + ' 条。请在浏览器中确认下载，随后在「本机利润表核对」打开 CSV。'
})
window.addEventListener('pagehide', reset)
window.addEventListener('pageshow', e => {
  if (e.persisted) reset()
})
reset()
