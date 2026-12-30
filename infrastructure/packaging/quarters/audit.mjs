import { columns, csv, record, residual, units } from '../excerpt/filing.mjs'

const cap = 384 * 1024
const ends = ['03-31', '06-30', '09-30', '12-31']
const powers = [1n, 10000n, 1000000n, 100000000n]
const aliases = new Set(['归母净利润', '归属于母公司所有者的净利润'])

function requireField(ok, message) {
  if (!ok) throw Error(message)
}

function asDate(value) {
  const iso = value.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3')
  const stamp = Date.parse(iso + 'T00:00:00Z')
  requireField(
    /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(iso) &&
      !iso.startsWith('0000-') &&
      Number.isFinite(stamp) &&
      new Date(stamp).toISOString().slice(0, 10) === iso,
    '检查日期，使用 YYYY-MM-DD 或 YYYYMMDD。',
  )
  return iso
}

function todayAt(now = Date.now()) {
  return new Date(now + 28800000).toISOString().slice(0, 10)
}

function exact(raw, power = 1n) {
  if (raw === '') return null
  requireField(
    typeof raw === 'string' && /^-?\d{1,20}(?:\.\d{1,12})?$/.test(raw),
    '金额请用普通十进制数。缺项留空，负数使用半角减号。',
  )
  const [integer, fraction = ''] = raw.split('.')
  return BigInt(integer + fraction.padEnd(12, '0')) * power
}

function show(number, sign = false) {
  if (number === null) return ''
  const digits = (number < 0n ? -number : number).toString().padStart(13, '0')
  const fraction = digits.slice(-12).replace(/0+$/, '').padEnd(2, '0')
  return (number < 0n ? '-' : sign && number > 0n ? '+' : '') + digits.slice(0, -12) + '.' + fraction
}

function parse(text, now = Date.now()) {
  requireField(
    typeof text === 'string' && text.length <= cap && new TextEncoder().encode(text).length <= cap,
    '只读 384 KiB 以内的 UTF-8 摘录。',
  )
  const lines = text
    .replace(/^\uFEFF/, '')
    .replaceAll('\r\n', '\n')
    .replace(/\n$/, '')
    .split('\n')
  requireField(
    lines.length >= 2 && lines.length <= 2001,
    '使用摘录助手的中文模板，含表头和 1 至 2,000 行记录。',
  )
  const headings = lines
    .shift()
    .split(',')
    .map(s => (aliases.has(s) ? columns[6] : s))
  requireField(
    headings.length === columns.length && columns.every(h => headings.includes(h)),
    '请保留中文摘录的 11 个表头，归母列只能有一个。',
  )
  const order = columns.map(h => headings.indexOf(h))
  const records = []
  const today = todayAt(now)
  for (const [offset, line] of lines.entries()) {
    try {
      const tokens = line.split(',')
      requireField(
        tokens.length === columns.length && !/["\r\t]/.test(line),
        '请用摘录助手导出的逗号分列格式，检查列数和引号。',
      )
      const [code, p, a, scope, unit, total, parent, minority, eps, basic, diluted] = order.map(
        i => tokens[i],
      )
      const period = asDate(p),
        announced = asDate(a)
      requireField(scope === '合并累计', '只核对合并累计。请移除其他口径和单季记录。')
      requireField(unit === '' || units.includes(unit), '请按原表选人民币利润单位。')
      requireField(eps === '' || eps === '元/股', '每股收益单位应为元/股。')
      const values = [total, parent, minority, basic, diluted]
      const scale = powers[units.indexOf(unit)] ?? 1n
      const amounts = values.map((v, i) => exact(v, i < 3 ? scale : 1n))
      const data = { width: 1, rows: values.map((v, index) => ({ index, values: [v] })) }
      const [symbol] = record(
        data,
        0,
        { code, period, announced, scope, unit, eps: eps === '元/股' },
        today,
      )
      const year = period.slice(0, 4)
      const quarter = ends.indexOf(period.slice(5))
      if (records.length) {
        requireField(
          symbol === records[0].symbol && year === records[0].year,
          '每次只核对一只证券的同一年度。',
        )
      }
      const residualText = residual(values)
      records.push({
        year,
        symbol,
        quarter,
        announced,
        line: offset + 2,
        parent: amounts[1],
        signature: amounts.map(n => (n === null ? '' : String(n))).join('/'),
        inconsistent: residualText !== null && residualText !== '0',
      })
    } catch (error) {
      throw Error('第 ' + (offset + 2) + ' 行。' + error.message)
    }
  }
  return { symbol: records[0].symbol, year: records[0].year, records }
}

function pick(items) {
  if (!items.length) return { amount: null, reason: '截止日前无记录', date: '', lines: [] }
  const date = items.reduce((best, r) => (r.announced > best ? r.announced : best), '')
  const same = items.filter(r => r.announced === date)
  const first = same[0],
    lines = same.map(r => r.line)
  let reason = ''
  if (same.some(r => r.signature !== first.signature)) reason = '同日多条不同，待核'
  else if (first.inconsistent) reason = '三项利润不平，待核'
  else if (first.parent === null) reason = '缺归母净利润'
  return { amount: reason ? null : first.parent, date, lines, reason }
}

function snapshot(batch, before) {
  const visible = batch.records.filter(r => r.announced < before)
  const chosen = ends.map((_, i) => pick(visible.filter(r => r.quarter === i)))
  const points = chosen.map((r, i) => {
    const previous = chosen[i - 1]
    let problem = r.reason
    if (!problem && previous?.amount === null) problem = '缺可用的上一期累计'
    if (!problem && previous && previous.date > r.date) problem = '上一期更新较晚，先核对版本'
    const single = problem ? null : r.amount - (previous ? previous.amount : 0n)
    return { ...r, single, problem }
  })
  return { points, before, count: visible.length }
}

function compare(batch, a, b, now = Date.now()) {
  const left = asDate(a),
    right = asDate(b)
  requireField(
    left < right && right <= todayAt(now + 86400000),
    'A 截止日须早于 B。B 最晚可选上海明天，只看截止日之前的公告。',
  )
  const first = snapshot(batch, left)
  const last = snapshot(batch, right)
  const changes = first.points.map((r, i) => {
    const s = last.points[i]
    return r.single === null || s.single === null ? null : s.single - r.single
  })
  return { first, last, changes }
}

function checkPrinted(batch, comparison, date, values) {
  const issued = asDate(date)
  requireField(
    issued >= batch.year + '-12-31' && issued < comparison.last.before,
    '分季表的公告日须从报告年末起，并且早于 B 截止日。',
  )
  requireField(values.length === 4, '分季表须按季度填写。')
  const cells = values.map((text, i) => {
    const reported = exact(text)
    const value = comparison.last.points[i]
    if (reported === null) return { reported, delta: null, message: '未填' }
    if (value.single === null) return { reported, delta: null, message: '缺可比单季' }
    if (value.date > issued) return { reported, delta: null, message: '累计更新较晚' }
    const delta = value.single - reported
    return { reported, delta, message: delta === 0n ? '相同' : '有差异' }
  })
  return {
    cells,
    matched: cells.filter(c => c.delta === 0n).length,
    compared: cells.filter(c => c.delta !== null).length,
  }
}

function example() {
  const rows = [
    ['0331', '2024-04-25', '元', '300000'],
    ['0630', '2024-08-22', '万元', '90'],
    ['0930', '2024-10-28', '元', '700000'],
    ['0331', '2025-04-26', '万元', '-10'],
    ['0630', '2025-04-26', '元', '500000'],
    ['0930', '2025-04-26', '万元', '30'],
    ['1231', '2025-04-26', '百万元', '0.8'],
  ]
  return csv(
    rows.map(([period, date, unit, value]) => [
      '304999.SZ',
      '2024' + period,
      date.replaceAll('-', ''),
      '合并累计',
      unit,
      '',
      value,
      '',
      '',
      '',
      '',
    ]),
  ).replaceAll('\r\n', '\n')
}

export const audit = Object.freeze({ parse, compare, show, checkPrinted, todayAt, example, cap })
