import { audit } from './audit.mjs'

function mount(reference) {
  const $ = id => document.getElementById(id)
  const node = (tag, txt = '', cls = '') => {
    const e = document.createElement(tag)
    e.textContent = txt
    e.className = cls
    return e
  }
  const labels = {
    equal: '相同',
    overlap: '范围相容',
    different: '有差异',
    missing: '缺项',
    zero: '零值待核',
    edge: '边界待核',
    ambiguous: '单位待核',
    onlyShares: '仅万股相容',
    onlyLots: '仅万手相容',
    compatible: '四项相容',
    check: '待核实',
    unpaired: '单侧出现',
    duplicate: '有重复',
  }
  const tone = status =>
    ['equal', 'overlap', 'compatible'].includes(status)
      ? 'good'
      : status === 'different'
        ? 'bad'
        : 'hold'
  const tag = s => node('span', labels[s], 'pill ' + tone(s))
  const fmt = n => n.toLocaleString('zh-CN')
  const half = n => fmt(n / 2n) + (n % 2n ? '.5' : '')
  const units = { shares: '万股', lots: '万手', unknown: '万' }
  const fields = [
    ['close', '收盘价', 'close', ' 元'],
    ['pct', '涨跌幅', 'pct_chg', '%'],
    ['volume', '成交量', 'vol_10k', ''],
    ['amount', '成交额', 'amount_yi', ' 亿元'],
  ]
  let revision = 0,
    demo = null,
    data = [],
    current = null
  function reset() {
    revision++
    data = []
    current = null
    demo = null
    $('go').disabled = false
    $('result').hidden = true
    $('alert').hidden = true
    $('alert').textContent = ''
    $('filter').value = 'all'
    for (const id of [
      'metrics',
      'list',
      'cells',
      'scale',
      'unpaired',
      'where',
      'day',
      'notice',
      'baseline',
      'status',
      'legend',
      'info',
    ])
      $(id).replaceChildren()
  }
  function showForm(open) {
    $('inputs').hidden = !open
    $('upload').setAttribute('aria-expanded', String(open))
    $('upload').textContent = open ? '收起文件选择' : '选择本机文件'
  }
  function emptyFiles() {
    $('a').value = ''
    $('b').value = ''
  }
  function metric(title, n, total, hint) {
    const card = node('div', '', 'metric')
    const strong = node('strong', String(n))
    if (total !== null) strong.append(node('small', ' / ' + total))
    card.append(node('span', title), strong, node('small', hint))
    $('metrics').append(card)
  }
  function amountText(volume, unit) {
    const multiple = unit === 'lots' ? 100n : 1n
    return fmt(volume.value * multiple) + ' 股 ± ' + half(volume.step * multiple) + ' 股'
  }
  function print(r, field, key, suffix) {
    return r.raw[key] ? r.raw[key] + (field === 'volume' ? units[r.unit] : suffix) : '未给出'
  }
  function explain(r) {
    const v = r.cells.volume
    const notes = []
    if (r.B[0].unit === 'unknown') {
      notes.push(
        {
          onlyLots: '按万手试算才相容。',
          onlyShares: '按万股试算才相容。',
          different: '两种试算均不相容。',
        }[v] || '',
      )
      notes.push('B 没写清成交量单位，请核对原表说明。')
    }
    if (Object.values(r.cells).includes('zero')) notes.push('量额出现零值，不能据此认定没有成交。')
    if (Object.values(r.cells).includes('edge')) notes.push('仅在舍入边界可能相同，请查更高精度的原值。')
    if (Object.values(r.cells).includes('missing')) notes.push('缺少的字段保持为空。')
    if (r.status === 'different') notes.push('请检查原始精度、交易范围和复权方式。')
    return notes.join('') || '四项都能对上。显示精度内相容仍可能对应不同的原值。'
  }
  function draw(r, button) {
    current = r
    $('list').querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed', 'false')
    button?.setAttribute('aria-pressed', 'true')
    $('day').textContent = r ? r.code + ' · ' + r.date : '没有符合条件的记录'
    $('status').hidden = !r
    $('where').textContent = r ? '' : '请换一个筛选条件。'
    $('values').hidden = !r?.cells
    $('explain').hidden = true
    $('notice').hidden = !r
    for (const id of ['cells', 'scale', 'unpaired', 'baseline', 'notice']) $(id).replaceChildren()
    if (!r) return
    $('status').textContent = labels[r.status]
    $('status').className = 'pill ' + tone(r.status)
    $('notice').className = tone(r.status)
    const ref = (rows, label) =>
      label + (rows.length === 1 ? ' 第 ' + rows[0].line + ' 行' : ' 共 ' + rows.length + ' 条')
    $('where').textContent = ref(r.A, 'A') + ' · ' + ref(r.B, 'B') + ' · 行号含表头'
    if (!r.cells) {
      for (const side of ['A', 'B']) {
        for (const item of r[side].slice(0, 6)) {
          $('unpaired').append(
            node(
              'p',
              side +
                ' 第 ' +
                item.line +
                ' 行 · ' +
                fields.map(([f, name, k, u]) => name + ' ' + print(item, f, k, u)).join('  /  '),
            ),
          )
        }
        if (r[side].length > 6)
          $('unpaired').append(node('p', side + ' 还有 ' + (r[side].length - 6) + ' 条未展开。'))
      }
      $('notice').textContent =
        r.status === 'duplicate'
          ? '同一证券和日期有重复记录，请先核实版本。未挑选任何一条。'
          : '只有一边提供这一天的记录。请对照查询范围，不能推断停牌。'
      return
    }
    const a = r.A[0],
      b = r.B[0]
    for (const [field, title, key, suffix] of fields) {
      const tr = node('tr')
      const th = node('th', title)
      th.scope = 'row'
      tr.append(th)
      for (const [item, name] of [
        [a, 'A'],
        [b, 'B'],
      ]) {
        const td = node('td', print(item, field, key, suffix))
        td.dataset.label = name
        tr.append(td)
      }
      const t = node('td')
      t.append(tag(r.cells[field]))
      tr.append(t)
      $('cells').append(tr)
    }
    if (a.volume && b.volume) {
      $('explain').hidden = false
      $('baseline').textContent =
        'A 按' + units[a.unit] + '换算为 ' + amountText(a.volume, a.unit) + '。± 表示原文末位的一半。'
      for (const unit of b.unit === 'unknown' ? ['shares', 'lots'] : [b.unit]) {
        const card = node('div')
        card.append(
          node('small', 'B 按' + units[unit] + (b.unit === 'unknown' ? '试算' : '换算')),
          node('b', amountText(b.volume, unit)),
          tag(r[unit]),
        )
        $('scale').append(card)
      }
    }
    $('notice').textContent = explain(r)
  }
  function list() {
    const f = $('filter').value
    const rows = data.filter(r =>
      f === 'pending'
        ? r.status !== 'compatible'
        : f === 'unit'
          ? r.cells && r.B[0].unit === 'unknown'
          : f === 'zero'
            ? r.cells?.amount === 'zero'
            : true,
    )
    $('legend').textContent =
      '显示 ' + rows.length + ' / ' + data.length + ' 个证券与交易日组合。上方统计始终覆盖全部记录。'
    $('list').replaceChildren()
    const selected = rows.includes(current) ? current : rows[0]
    let chosen = null
    for (const r of rows) {
      const button = node('button')
      const title = node('span', '', 'split')
      title.append(node('b', r.date), tag(r.status))
      button.append(
        title,
        node(
          'small',
          r.code +
            (r.cells
              ? ' · ' + labels[r.cells.volume]
              : ' · A ' + r.A.length + ' 条 / B ' + r.B.length + ' 条'),
        ),
      )
      button.setAttribute('aria-pressed', 'false')
      button.onclick = () => draw(r, button)
      $('list').append(button)
      if (r === selected) chosen = button
    }
    draw(selected, chosen)
    $('list').scrollTop = chosen
      ? chosen.getBoundingClientRect().top -
        $('list').getBoundingClientRect().top +
        $('list').scrollTop -
        5
      : 0
  }
  function render(pair, isDemo) {
    const { rows, summary: s } = audit.analyse(pair.a, pair.b, reference)
    data = rows
    demo = isDemo ? pair : null
    $('info').textContent =
      (isDemo ? '虚构示例' : '本机文件') +
      ' · 唯一配对 ' +
      s.paired +
      ' / ' +
      s.total +
      ' 组，收盘相同 ' +
      s.close +
      ' 组，涨跌幅相容 ' +
      s.pct +
      ' 组。'
    metric('唯一配对', s.paired, s.total, '单侧与重复共 ' + (s.total - s.paired) + ' 组')
    metric('四项相容', s.compatible, s.paired, '只计单位明确的记录')
    metric('B 单位未注明', s.unknown, null, '仅万股 ' + s.onlyShares + ' · 仅万手 ' + s.onlyLots)
    metric('成交额为零', s.zeroAmount, null, '金额相容 ' + s.amount + ' 组')
    $('downloads').hidden = !isDemo
    $('result').hidden = false
    list()
  }
  function load() {
    reset()
    emptyFiles()
    showForm(false)
    render(audit.example($('demo').value), true)
  }
  function save(k) {
    if (!demo) return
    const url = URL.createObjectURL(new Blob([demo[k]], { type: 'text/csv;charset=utf-8' }))
    const a = node('a')
    a.href = url
    a.download = 'fictional-display-' + $('demo').value + '-' + k + '.csv'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1500)
  }
  async function read(file) {
    if (!file || !file.size || file.size > audit.cap)
      throw Error('请选择两份非空文件，每份最多 384 KiB。')
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
    } catch {
      throw Error('文件不可读或不是有效的 UTF-8。')
    }
  }
  $('go').onclick = async () => {
    reset()
    const id = revision
    $('go').disabled = true
    $('info').textContent = '正在本机读取两份文件…'
    try {
      const [a, b] = await Promise.all([read($('a').files[0]), read($('b').files[0])])
      if (id === revision) render({ a, b }, false)
    } catch (e) {
      if (id === revision) {
        reset()
        $('alert').textContent = e.message
        $('alert').hidden = false
      }
    } finally {
      if (id === revision) $('go').disabled = false
    }
  }
  for (const k of ['a', 'b'])
    $(k).onchange = () => {
      reset()
      $('info').textContent = '文件尚未读取。两份都选好后点击「核对文件」。'
    }
  $('upload').onclick = () => {
    const open = $('inputs').hidden
    showForm(open)
    if (open) $('a').focus()
  }
  $('clear').onclick = () => {
    reset()
    emptyFiles()
    $('info').textContent = '已清空本页。可以选择本机文件或载入示例。'
  }
  $('saveA').onclick = () => save('a')
  $('saveB').onclick = () => save('b')
  $('load').onclick = load
  $('demo').onchange = load
  $('filter').onchange = list
  document.querySelector('a[href="#rules"]').onclick = () => {
    $('rules').open = true
  }
  load()
}
