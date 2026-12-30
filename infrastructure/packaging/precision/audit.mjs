import { cap, marketCode, requireValue, scaled } from '../bars.mjs'

// Preserve trailing zeros. Work in 0.0001 percentage points, shares and fen.
// When the origin of a printed volume is unspecified, try both scales without
// using a price, an amount or a neighbouring session to pick a winner.
const columns = 'ts_code,trade_date,close,pct_chg,vol_10k,vol_unit,amount_yi'.split(',')
function display(text, digits, title, signed = false) {
  if (text === '') return null
  const m = /^([+-]?)(\d{1,12})(?:\.(\d{1,10}))?$/.exec(text)
  requireValue(
    m && (signed || !m[1]) && (m[3]?.length || 0) <= digits,
    title +
      '须填' +
      (signed ? '带正负号或不带符号的' : '非负') +
      '普通数字，最多 ' +
      digits +
      ' 位小数。',
  )
  const step = 10n ** BigInt(digits - (m[3]?.length || 0))
  const value = BigInt(m[2] + (m[3] || '')) * step * (m[1] === '-' ? -1n : 1n)
  return { value, step }
}

function parseFile(text, side, context) {
  requireValue(
    typeof text === 'string' && text.length > 0 && text.length <= cap,
    side + ' 需要非空的 UTF-8 文件，最多 384 KiB。',
  )
  const [header, ...lines] = text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n$/, '')
    .split('\n')
  requireValue(lines.length >= 1 && lines.length <= 1000, side + ' 需要表头和 1 至 1,000 条记录。')
  function split(line) {
    requireValue(line.length <= 1024 && /^[\x20-\x7e]+$/.test(line), '含空行、超长行或非标准字符。')
    const cells = line.split(',')
    requireValue(cells.length === columns.length, '每行须有七列。请去除千位逗号。')
    return cells.map(c => {
      const clean = c.trim()
      requireValue(/^(?:[^"]*|"[^"]*")$/.test(clean), '引号不成对。')
      return clean.replace(/^"|"$/g, '')
    })
  }
  const names = split(header)
  requireValue(
    columns.every(c => names.includes(c)),
    side + ' 表头不符，请对照文件格式。',
  )
  for (const [i, line] of lines.entries()) {
    try {
      const cells = split(line)
      const row = Object.fromEntries(names.map((name, index) => [name, cells[index]]))
      requireValue(/^\d{4}-\d{2}-\d{2}$/.test(row.trade_date), '日期须写成 YYYY-MM-DD。')
      const day = row.trade_date.replaceAll('-', '')
      requireValue(context.days.has(day), '日期须为随附日历中的开市日。')
      requireValue(day < context.today, '只核对上海日期早于今天的记录。')
      const code = marketCode(row.ts_code, day)
      const close = scaled(row.close, 2, '收盘价')
      requireValue(close > 0n, '收盘须大于零。')
      const unit = row.vol_unit
      requireValue(
        ['shares', 'lots'].includes(unit) || (side === 'B' && unit === 'unknown'),
        side === 'A'
          ? 'A 必须注明万股 shares 或万手 lots。'
          : 'B 数量单位须为 shares、lots 或 unknown。',
      )
      const pct = display(row.pct_chg, 4, '涨跌幅', true)
      const volume = display(row.vol_10k, 4, '成交量')
      const amount = display(row.amount_yi, 10, '成交额')
      const key = code + ' ' + row.trade_date
      if (!context.groups.has(key)) context.groups.set(key, { code, date: row.trade_date, A: [], B: [] })
      context.groups.get(key)[side].push({ line: i + 2, raw: row, unit, close, pct, volume, amount })
    } catch (error) {
      throw Error(side + ' 第 ' + (i + 2) + ' 行。' + error.message)
    }
  }
}

// For the two printed values to be compatible, there must be at least one
// unrounded value in both open half-step intervals. A tie alone is inconclusive.
// Share counts and fen also require a positive integer in that intersection.
function intersect(a, b, discrete = true) {
  if (a === null || b === null) return 'missing'
  if (discrete && (!a.value || !b.value)) return 'zero'
  const x = 2n * a.value,
    y = 2n * b.value
  const low = x - a.step > y - b.step ? x - a.step : y - b.step
  const high = x + a.step < y + b.step ? x + a.step : y + b.step
  if (low > high) return 'different'
  if (!discrete) return low === high ? 'edge' : 'overlap'
  // Both volumes/amounts are positive nonzero printed multiples of their step.
  if (low / 2n + 1n <= (high - 1n) / 2n) return 'overlap'
  return (low + 1n) / 2n <= high / 2n ? 'edge' : 'different'
}

function toShares(displayed, unit) {
  if (!displayed || unit === 'shares') return displayed
  requireValue(unit === 'lots', '成交量的计量单位未知。')
  return { value: 100n * displayed.value, step: 100n * displayed.step }
}

function compare(group) {
  const { A, B } = group
  if (A.length > 1 || B.length > 1) return { ...group, status: 'duplicate' }
  if (!A.length || !B.length) return { ...group, status: 'unpaired' }
  const a = A[0],
    b = B[0]
  const close = a.close === b.close ? 'equal' : 'different'
  const pct = intersect(a.pct, b.pct, false)
  const amount = intersect(a.amount, b.amount)
  const v = toShares(a.volume, a.unit)
  const shares = intersect(v, toShares(b.volume, 'shares'))
  const lots = intersect(v, toShares(b.volume, 'lots'))
  let volume = b.unit === 'lots' ? lots : shares
  if (b.unit === 'unknown' && !['missing', 'zero'].includes(shares)) {
    if (shares === 'different' && lots === 'different') volume = 'different'
    else if (shares === 'edge' || lots === 'edge') volume = 'edge'
    else if (shares === lots) volume = 'ambiguous'
    else volume = shares === 'overlap' ? 'onlyShares' : 'onlyLots'
  }
  const cells = { close, pct, volume, amount }
  const all = Object.values(cells)
  const status = all.includes('different')
    ? 'different'
    : all.every(s => s === 'equal' || s === 'overlap')
      ? 'compatible'
      : 'check'
  return { ...group, status, cells, shares, lots }
}

function analyse(a, b, ref, now = Date.now()) {
  const today = new Date(now + 8 * 3600000).toISOString().slice(0, 10).replaceAll('-', '')
  const ctx = { today, days: new Set(ref.sessions), groups: new Map() }
  parseFile(a, 'A', ctx)
  parseFile(b, 'B', ctx)
  const rows = [...ctx.groups.keys()].sort().map(k => compare(ctx.groups.get(k)))
  const pairs = rows.filter(r => r.cells)
  const count = (field, value) => pairs.filter(x => x.cells[field] === value).length
  return {
    rows,
    summary: {
      total: rows.length,
      paired: pairs.length,
      compatible: rows.filter(r => r.status === 'compatible').length,
      close: count('close', 'equal'),
      pct: count('pct', 'overlap'),
      amount: count('amount', 'overlap'),
      zeroAmount: count('amount', 'zero'),
      unknown: pairs.filter(r => r.B[0].unit === 'unknown').length,
      onlyShares: count('volume', 'onlyShares'),
      onlyLots: count('volume', 'onlyLots'),
      sameVolume: count('volume', 'overlap'),
    },
  }
}

function example(mode = 'scale') {
  const join = lines => [columns.join(','), ...lines, ''].join('\n')
  const a = [
    '304999.SZ,2025-12-22,12.00,+0.84,3200.1,shares,3.84',
    '304999.SZ,2025-12-23,12.10,+0.83,2901.4,shares,3.51',
    '304999.SZ,2025-12-24,12.10,0.00,2400.0,shares,2.90',
    '304999.SZ,2025-12-25,12.20,+0.83,2700.0,shares,3.29',
  ]
  const b = [
    '304999.SZ,2025-12-22,12.000,0.840,32.00,unknown,0.00',
    '304999.SZ,2025-12-23,12.100,+0.833,2901.37,unknown,3.51',
    '304999.SZ,2025-12-24,12.100,0.000,24.00,lots,2.90',
    '304999.SZ,2025-12-25,12.200,+0.826,2700.00,shares,3.29',
  ]
  if (mode === 'gaps') {
    a.push(a[0])
    b[1] = b[1].replace('304999', '304998')
    b[2] = b[2].replace(',2.90', ',')
  } else if (mode === 'edge') {
    b[0] = b[0].replace('0.840,32.00,unknown,0.00', '0.85,3200.2,shares,3.84')
    b[1] = b[1].replace('2901.37,unknown', '29.01,shares')
    b[2] = b[2].replace('12.100', '12.110')
    b[3] = b[3].replace('3.29', '3.80')
  } else requireValue(mode === 'scale', '未知示例。')
  return { a: join(a), b: join(b.toReversed()) }
}

export const audit = Object.freeze({ analyse, example, cap, intersect })
