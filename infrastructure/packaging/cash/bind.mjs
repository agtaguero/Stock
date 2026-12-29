import { audit } from './audit.mjs'

function mount(calendar) {
  const $ = id => document.getElementById(id)
  const claim = ['code', 'notice', 'record', 'ex']
  const cash = ['mode', 'ten', 'stated']
  const quotes = ['old', 'ref', 'end']
  const all = [...claim, ...cash, ...quotes]
  const numbers = [
    'rounded',
    'fileValue',
    'raw',
    'delta',
    'byFile',
    'byClose',
    'math',
    'keyline',
    'remark',
    'basis',
  ]
  let request = 0,
    fromFile = false,
    practice = false
  const payload = () =>
    Object.fromEntries([
      ...all.map(id => [id, $(id).value.trim()]),
      ['confirmed', $('confirmed').checked],
    ])
  const put = (id, value) => {
    $(id).textContent = value
  }
  const scope = () => put('scope', practice ? '练习中 · 清空后换为个人核对' : '本机核对')
  function status(title, hint, state = '') {
    $('status').dataset.state = state
    put('headline', title)
    put('subhead', hint)
    $('details').hidden = true
    $('help').hidden = false
    for (const id of numbers) put(id, '')
    $('tie').hidden = true
  }
  function priceFields(message) {
    fromFile = false
    $('check').disabled = false
    $('confirmed').checked = false
    $('file').value = ''
    for (const id of quotes) {
      $(id).value = ''
      $(id).readOnly = false
    }
    put('sourceStatus', message)
  }
  function scheme() {
    const value = $('mode').value
    $('byTen').hidden = value !== 'standard'
    $('byShare').hidden = value !== 'specified'
    put(
      'noticeLine',
      {
        standard: '仅限全体股份等额派现，无回购股被剔除，不同时送转或配股。',
        specified: '按公告明确指定的每股金额照录，保留末位。未写明指定值就暂停。',
        other: '本页无法核对该方案。请查看实施公告的完整计算方法。',
      }[value] || '限不改变股本的纯现金分派。缺少公告时，请先查原文。',
    )
  }
  function view() {
    if (window.matchMedia('(max-width:900px)').matches) {
      $('result').focus({ preventScroll: true })
      $('result').scrollIntoView({ block: 'start' })
    }
  }
  function check() {
    const input = payload()
    try {
      const data = audit.reconcile(input, calendar)
      status(
        data.same ? '按分核对相符' : '前收仍有差异',
        data.same
          ? '金额可解释这次前收差异。还须核对是否为同一次分派，原始值与提示均保留。'
          : '请先核对币种、单位、股份范围、文件版本和公告指定的计算方法。不要替换原始值。',
        data.same ? 'match' : 'mismatch',
      )
      $('help').hidden = true
      $('details').hidden = false
      put(
        'keyline',
        (practice ? '虚构 · ' : '') + input.code.toUpperCase() + '　' + input.record + ' → ' + input.ex,
      )
      put(
        'basis',
        input.mode === 'standard'
          ? '每 10 股 ' + input.ten + ' 元 ÷ 10 = 每股 ' + data.per + ' 元'
          : '按公告指定的每股 ' + data.per + ' 元计算',
      )
      put('math', data.prev + ' − ' + data.per + ' = ' + data.exact + ' 元')
      for (const id of ['rounded', 'delta', 'raw', 'byFile', 'byClose']) put(id, data[id])
      put('fileValue', data.ref)
      $('tie').hidden = !data.tie
      put(
        'remark',
        '除息日收盘 ' +
          data.end +
          ' 元。这里只重算两种涨跌幅，不读取文件原有涨跌列，也不计算实际投资收益。',
      )
    } catch (err) {
      status('暂停核对', err.message, 'blocked')
    }
    view()
  }
  function blank() {
    request++
    practice = false
    for (const id of all) $(id).value = ''
    priceFields('可手填三个价格，或按上方的代码和日期选一份 CSV。')
    scheme()
    status('等你核对两份资料', '可先点上方的「样例 08」。')
    put('scope', '等待输入')
  }
  function example(kind) {
    blank()
    practice = true
    scope()
    const demo = {
      code: '300001.SZ',
      notice: '2025-12-24',
      record: '2025-12-29',
      ex: '2025-12-30',
      old: '12.00',
      ref: '11.90',
      end: '12.10',
      mode: kind === 'example' ? 'standard' : 'specified',
      ten: kind === 'example' ? '1.00' : '',
      stated: kind === 'different' ? '0.0943127' : '',
    }
    for (const [id, value] of Object.entries(demo)) $(id).value = value
    scheme()
    put('sourceStatus', '使用样例 08 的两天价格。公告、方案与金额均为练习设定，不代表真实公司事件。')
    $('confirmed').checked = true
    check()
  }
  function changed(id) {
    if (claim.includes(id)) {
      request++
      if (fromFile || $('check').disabled || quotes.some(key => $(key).value)) {
        priceFields('代码或日期已改，请重新填写或读取文件。')
      }
    }
    if (id === 'mode') {
      $('ten').value = ''
      $('stated').value = ''
      scheme()
    }
    if (id !== 'confirmed') $('confirmed').checked = false
    scope()
    status('资料已更改', '核实后重新计算。')
  }
  for (const id of [...all, 'confirmed']) $(id).addEventListener('input', () => changed(id))
  $('file').addEventListener('change', async () => {
    const file = $('file').files[0]
    if (!file) return
    const version = ++request
    scope()
    priceFields('仅读取本机数据，正在核对代码、日期与前收。')
    for (const id of quotes) $(id).readOnly = true
    status('正在核对日线', '请稍候。')
    $('check').disabled = true
    try {
      if (file.size > audit.limit) throw new Error('文件超过 384 KiB，请先在本地筛选。')
      const bytes = await file.arrayBuffer()
      if (version !== request) return
      let text
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      } catch {
        throw new Error('请使用 UTF-8 编码的 CSV。')
      }
      const result = audit.extract(text, payload(), calendar)
      for (const id of quotes) $(id).value = result[id]
      fromFile = true
      put('sourceStatus', '已读取 ' + result.source + ' 的两个交易日，价格锁定。请核对口径后再计算。')
      status('已找到两天记录', '请核实公告、文件和未复权口径。')
    } catch (err) {
      if (version !== request) return
      priceFields('未载入任何日线。' + err.message)
      status('没有使用这份文件', err.message, 'blocked')
    } finally {
      if (version === request) $('check').disabled = false
    }
  })
  $('load').onclick = () => $('file').click()
  $('manual').onclick = () => {
    request++
    scope()
    priceFields('已清空价格。请填同一证券、上述两个交易日的未复权价格。')
    status('等待两天日线', '重新填写后，核实资料再计算。')
    $('old').focus()
  }
  $('check').onclick = check
  $('clear').onclick = () => {
    blank()
    $('code').focus()
  }
  for (const id of ['example', 'different', 'missing']) $(id).onclick = () => example(id)
  put('years', calendar.first + ' 至 ' + calendar.last)
  blank()
}
