// Pure, one-security checks. Values stay in integer shares or fen through reduction.
const minuteFields = ['ts_code', 'trade_time', 'close', 'open', 'high', 'low', 'vol', 'amount']
const dayFields = ['ts_code', 'trade_date', 'open', 'high', 'low', 'close', 'vol', 'amount']
const dayExtra = ['pre_close', 'change', 'pct_chg', 'ah_vol', 'ah_amount']
const valueKeys = ['open', 'high', 'low', 'close', 'volume', 'amount']
const cap = 384 * 1024
const maxValue = 9007199254740991n
const extraSlots = ['09:30', '14:58', '14:59']

function requireValue(ok, message) {
  if (!ok) throw new Error(message)
}

function scaled(raw, digits, field) {
  requireValue(
    /^\d{1,18}(?:\.\d{1,12})?$/.test(raw),
    field + '须为普通非负数字，不能带单位、指数或公式。',
  )
  const [whole, fraction = ''] = raw.split('.')
  requireValue(!/[1-9]/.test(fraction.slice(digits)), field + '无法精确换算为分或股。')
  const result = BigInt(whole + fraction.slice(0, digits).padEnd(digits, '0'))
  requireValue(result <= maxValue, field + '超出本机日线格式的范围。')
  return result
}

function readRows(text, daily = false) {
  requireValue(
    typeof text === 'string' && text.length > 0 && text.length <= cap,
    '请选非空的 UTF-8 文件，大小不超过 384 KiB。',
  )
  const all = text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n$/, '')
    .split('\n')
  requireValue(
    all.length >= 2 && all.length <= (daily ? 2 : 513),
    daily ? '日线文件需要表头和一条同股同日记录。' : '分钟文件需要表头和 1 至 512 条记录。',
  )
  // The supported columns contain only short, plain scalars. Delimited
  // or multiline quoted values never appear in the accepted vocabulary.
  const parsed = all.map((line, i) => {
    requireValue(
      line.length > 0 && line.length <= 2048 && /^[\x20-\x7e]+$/.test(line),
      '第 ' + (i + 1) + ' 行为空、超长或含非标准字符。',
    )
    return line.split(',').map(cell => {
      const clean = cell.trim()
      requireValue(/^(?:[^"]*|"[^"]*")$/.test(clean), '第 ' + (i + 1) + ' 行的引号有误。')
      return clean.replace(/^"|"$/g, '')
    })
  })
  const header = parsed.shift()
  const required = daily ? dayFields : minuteFields
  const allowed = new Set([...required, ...(daily ? dayExtra : [])])
  requireValue(
    header.length === new Set(header).size &&
      required.every(k => header.includes(k)) &&
      header.every(k => allowed.has(k)),
    daily
      ? '请检查日线表头，须含八个必填字段，且无重复列或其他列。'
      : '分钟表头应为八列，不能有行号、重复列或其他列。',
  )
  return parsed.map((row, i) => {
    requireValue(row.length === header.length, '第 ' + (i + 2) + ' 行列数与表头不同。')
    return Object.fromEntries(header.map((k, n) => [k, row[n]]))
  })
}

function marketCode(raw, day) {
  const code = raw.toUpperCase()
  const [n, m] = code.split('.')
  const ok =
    m === 'SH'
      ? /^(600|601|603|605|688)/.test(n)
      : m === 'SZ'
        ? (n >= '000001' && n <= '000999') ||
          (n >= '001200' && n <= '004999') ||
          (n >= '300000' && n <= '309799')
        : m === 'BJ' &&
          ((n.startsWith('920') && day >= '20240422') ||
            (/^(430|83|87)/.test(n) && day >= '20211115' && day < '20251009'))
  requireValue(/^\d{6}\.(SH|SZ|BJ)$/.test(code) && ok, '证券须为支持的六位 A 股代码，保留交易所后缀。')
  return code
}

function fields(row, daily) {
  const bar = {
    open: scaled(row.open, 2, '开盘价'),
    high: scaled(row.high, 2, '最高价'),
    low: scaled(row.low, 2, '最低价'),
    close: scaled(row.close, 2, '收盘价'),
    volume: scaled(row.vol, daily ? 2 : 0, '成交量'),
    amount: scaled(row.amount, daily ? 5 : 2, '成交额'),
  }
  const { low, high, open, close, volume, amount } = bar
  requireValue(
    low > 0n && low <= open && open <= high && low <= close && close <= high,
    '价格须大于零，开盘与收盘须在高低价之间。',
  )
  requireValue((volume === 0n) === (amount === 0n), '成交量和成交额的零值不一致。')
  requireValue(!daily || volume > 0n, '日线须含正成交量。')
  bar.outside = amount < low * volume || amount > high * volume
  return bar
}

function readDay(text, code, day) {
  const [r] = readRows(text, true)
  requireValue(
    /^(?:\d{4}-\d{2}-\d{2}|\d{8})$/.test(r.trade_date) && r.trade_date.replaceAll('-', '') === day,
    '日线与分钟线日期不同。',
  )
  requireValue(marketCode(r.ts_code, day) === code, '日线与分钟线证券不同。')
  for (const k of dayExtra)
    if (r[k]) requireValue(/^-?\d{1,18}(?:\.\d{1,12})?$/.test(r[k]), '日线可选列只能是数字或空白。')
  if (r.pre_close) requireValue(scaled(r.pre_close, 2, '前收') > 0n, '前收应为正。')
  const bar = fields(r, true)
  requireValue(!bar.outside, '日线量价超出范围。请确认 vol 为手，amount 为千元。')
  return bar
}

function total(bars) {
  const trades = bars.filter(b => b.volume > 0n)
  if (!trades.length) return null
  const result = {
    open: trades[0].open,
    close: trades.at(-1).close,
    high: trades[0].high,
    low: trades[0].low,
    volume: 0n,
    amount: 0n,
  }
  for (const t of trades) {
    if (t.high > result.high) result.high = t.high
    if (t.low < result.low) result.low = t.low
    result.volume += t.volume
    result.amount += t.amount
  }
  requireValue(
    result.volume <= maxValue && result.amount <= maxValue,
    '汇总量额超出本机日线格式的范围。',
  )
  return result
}

export {
  cap,
  dayExtra,
  dayFields,
  extraSlots,
  fields,
  marketCode,
  minuteFields,
  readDay,
  readRows,
  requireValue,
  scaled,
  total,
  valueKeys,
}
