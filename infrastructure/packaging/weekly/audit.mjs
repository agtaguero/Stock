import {
  cap,
  dayFields,
  dayExtra,
  fields,
  marketCode,
  readRows,
  requireValue,
  scaled,
  total,
  valueKeys,
} from '../bars.mjs'

// Single instrument, closed sessions only. Calendar days, prices, shares and
// amounts stay exact. A rounded printed amount is never an exact match.
const dayMs = 86400000
const asKey = date => date.toISOString().slice(0, 10).replaceAll('-', '')
const fromKey = key => new Date(Date.UTC(+key.slice(0, 4), +key.slice(4, 6) - 1, +key.slice(6)))

function weekFor(key, ref, sessions) {
  const d = fromKey(key)
  const monday = d.valueOf() - ((d.getUTCDay() + 6) % 7) * dayMs
  const weekdays = Array.from({ length: 5 }, (_, i) => asKey(new Date(monday + i * dayMs)))
  requireValue(
    +weekdays[0].slice(0, 4) >= ref.first && +weekdays[4].slice(0, 4) <= ref.last,
    '这周超出随附的休市日历，暂不计算。',
  )
  const expected = weekdays.filter(s => sessions.has(s))
  return { monday: weekdays[0], last: expected.at(-1), expected, weekdays }
}

function amountCell(text) {
  if (!/[eE]/.test(text)) return { raw: text, step: null }
  // Monetary amounts in thousands of yuan. The last significant digit
  // of a rendered mantissa defines one display step; no float conversion.
  const m = /^([1-9])\.(\d{5,12})[eE]\+?(\d{1,2})$/.exec(text)
  requireValue(m, '周成交额的科学计数须保留至少六位有效数字并使用非负指数。')
  const scale = 5 + Number(m[3]) - m[2].length
  requireValue(scale >= 0 && scale <= 10, '周成交额的显示位数超出范围。')
  const step = 10n ** BigInt(scale)
  const fen = BigInt(m[1] + m[2]) * step
  return { raw: String(fen / 100000n) + '.' + String(fen % 100000n).padStart(5, '0'), step }
}

function readSeries(text, weekly, context) {
  const { sessions, end, ref, byWeek, byDay } = context
  requireValue(typeof text === 'string' && text.length <= cap, '单份文件上限 384 KiB。')
  const [header, ...lines] = text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n$/, '')
    .split('\n')
  requireValue(
    header.length <= 2048 && lines.length >= 1 && lines.length <= 1000,
    '需要一行表头和 1 至 1,000 条记录。',
  )
  // Some exports have the same eight headings as daily prices. Our examples
  // carry an explicit period so the desktop daily importer rejects them.
  const columns = header.split(',')
  const period = columns.findIndex(c => /^(?:freq|"freq")$/.test(c.trim()))
  if (period >= 0) {
    requireValue(weekly, '含 freq 列的周期文件不能当成日线。')
    columns.splice(period, 1)
    requireValue(columns.length === dayFields.length, '周线表头须为八列，另可带 freq。')
  }
  for (const [i, line] of lines.entries()) {
    try {
      requireValue(line.length > 0 && line.length <= 2048, '空行或超长行。')
      let valuesText = line
      if (period >= 0) {
        const parts = line.split(',')
        requireValue(parts.length === dayFields.length + 1, '周线列数与表头不同。')
        const [freq] = parts.splice(period, 1)
        requireValue(/^(?:week|"week")$/.test(freq.trim()), '周线的 freq 列须逐行填 week。')
        valuesText = parts.join(',')
      }
      const [r] = readRows(columns.join(',') + '\n' + valuesText, true)
      requireValue(!weekly || Object.keys(r).length === dayFields.length, '周线只使用八个必填列。')
      requireValue(
        /^(?:\d{8}|\d{4}-\d{2}-\d{2})$/.test(r.trade_date),
        '日期须写成 YYYYMMDD 或 YYYY-MM-DD。',
      )
      const day = r.trade_date.replaceAll('-', '')
      requireValue(sessions.has(day), '日期须为随附日历中的开市日。')
      requireValue(day <= end, '交易日尚未收盘。')
      const code = marketCode(r.ts_code, day)
      if (!context.code) context.code = code
      requireValue(context.code === code, '两份表限同一证券，保留交易所后缀。')
      for (const k of dayExtra)
        if (r[k]) requireValue(/^-?\d{1,18}(?:\.\d{1,12})?$/.test(r[k]), '可选列只接受数字或空白。')
      const previous = r.pre_close ? scaled(r.pre_close, 2, '前收') : null
      requireValue(previous !== 0n, '前收应为正。')
      const afterHours = [
        r.ah_vol && scaled(r.ah_vol, 2, '盘后成交量'),
        r.ah_amount && scaled(r.ah_amount, 5, '盘后成交额'),
      ].some(Boolean)
      const amount = weekly ? amountCell(r.amount) : { raw: r.amount, step: null }
      const values = fields({ ...r, amount: amount.raw }, true)
      const { low, high, volume } = values
      const tolerance = amount.step ?? 0n
      requireValue(
        (low * volume - values.amount) * 2n <= tolerance &&
          (values.amount - high * volume) * 2n <= tolerance,
        '量价越界。请确认成交量为手、成交额为千元。',
      )
      const calendar = weekFor(day, ref, sessions)
      const key = calendar.monday
      if (!byWeek.has(key)) byWeek.set(key, { ...calendar, weekly: null })
      const week = byWeek.get(key)
      const record = {
        day,
        line: i + 2,
        values,
        previous,
        afterHours,
        amountText: r.amount,
        step: amount.step,
      }
      if (weekly) {
        requireValue(day === week.last, '周线日期须为本周最后一个开市日。')
        requireValue(!week.weekly, '同周有重复记录，请分开核对。')
        week.weekly = { ...record, tagged: period >= 0 }
      } else {
        requireValue(!byDay.has(day), '同日有重复记录，请分开核对。')
        byDay.set(day, record)
      }
    } catch (err) {
      throw Error((weekly ? '周线' : '日线') + '第 ' + (i + 2) + ' 行 · ' + err.message)
    }
  }
}

function cell(field, actual, weekly) {
  const expected = weekly.values[field]
  const delta = actual - expected
  let status = delta === 0n ? 'equal' : 'different'
  if (field === 'amount' && weekly.step !== null) {
    const twice = (delta < 0n ? -delta : delta) * 2n
    status = twice < weekly.step ? 'rounded' : twice === weekly.step ? 'tie' : 'different'
  }
  return { field, actual, expected, delta, status }
}

function analyse(dayText, weekText, ref, now = Date.now()) {
  // A local file cannot establish a suspension, the filing time or a live feed.
  const end = asKey(new Date(now + (8 - 15) * 3600000))
  const sessions = new Set(ref.sessions)
  const byWeek = new Map(),
    byDay = new Map()
  const context = { ref, end, sessions, byWeek, byDay, code: '' }
  readSeries(dayText, false, context)
  if (weekText !== null) readSeries(weekText, true, context)
  let previous
  for (const key of sessions) {
    const bar = byDay.get(key)
    if (bar && previous && bar.previous !== null && bar.previous !== previous.values.close) {
      bar.lastClose = previous.values.close
    }
    previous = bar
  }
  const weeks = [...byWeek.keys()].sort().map(key => {
    const week = byWeek.get(key)
    const days = week.expected.map(d => byDay.get(d)).filter(Boolean)
    const missing = week.expected.filter(d => !byDay.has(d))
    const result = missing.length ? null : total(days.map(d => d.values))
    const cells = result && week.weekly ? valueKeys.map(k => cell(k, result[k], week.weekly)) : []
    const status = !result
      ? 'incomplete'
      : !week.weekly
        ? 'noWeek'
        : ['different', 'tie', 'rounded', 'equal'].find(s => cells.some(c => c.status === s))
    return { ...week, days, missing, result, cells, status }
  })
  return {
    code: context.code,
    weeks,
    days: byDay.size,
    referenceWeeks: weeks.filter(w => w.weekly).length,
  }
}

// All examples are fictional. The last week spans New Year's Day.
function example(mode = 'complete') {
  const header = dayFields.join(',')
  const code = '304999.SZ,'
  const daily = [
    '20251218,11.85,12.04,11.78,11.96,185000,220150,11.84',
    '20251219,11.96,12.10,11.91,12.00,155000,186000,11.96',
    '20251222,12.00,12.16,11.90,12.09,200000,240000,12.00',
    '20251223,12.11,12.28,11.98,12.04,180000,217800,12.09',
    '20251224,11.90,12.03,11.76,11.86,240000,285600.4,11.90',
    '20251225,11.85,12.08,11.82,12.04,260000,312000,11.86',
    '20251226,12.10,12.18,12.00,12.14,190000,229900,12.04',
    '20251229,12.14,12.18,11.91,12.00,190000,228000,12.14',
    '20251230,12.02,12.32,11.98,12.25,200000,242000,12.00',
    '20251231,12.26,12.30,12.15,12.20,160000,195200,12.25',
  ]
  const weekly = [
    '20251219,11.74,12.10,11.68,12.00,910000,1073800',
    '20251226,12.00,12.28,11.76,12.14,1070000,1.285300e+06',
    '20251231,12.14,12.32,11.91,12.20,550000,665200',
  ]
  switch (mode) {
    case 'complete':
      break
    case 'short':
      daily.splice(0, 7)
      weekly.splice(0, 2)
      break
    case 'different':
      weekly[1] = weekly[1].replace('12.14,1070000', '12.15,1070000.01')
      break
    case 'missing':
      daily.splice(4, 1)
      break
    case 'tie':
      daily[4] = daily[4].replace('285600.4', '285600.5')
      break
    default:
      throw Error('未知样例。')
  }
  const table = (head, rows) => [head, ...rows.map(r => code + r), ''].join('\n')
  return {
    daily: table(header + ',pre_close', daily),
    weekly: table(
      header + ',freq',
      weekly.map(s => s + ',week'),
    ),
  }
}

export const audit = Object.freeze({ analyse, example, cap, valueKeys })
