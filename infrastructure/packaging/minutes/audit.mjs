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

function analyse(text, dayText, ref, now = Date.now()) {
  const lines = readRows(text)
  let code = '',
    day = ''
  const byTime = new Map()
  const expected = new Map(ref.pairs.map(([a, b]) => [b, a]))
  const localNow = new Date(now + 8 * 3600000).toISOString()
  for (const [i, r] of lines.entries()) {
    try {
      const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}):00$/.exec(r.trade_time)
      requireValue(m, 'trade_time 须为 YYYY-MM-DD HH:MM:00。')
      const date = m[1].replaceAll('-', ''),
        time = m[2]
      if (!day) {
        requireValue(
          ref.sessions.includes(date),
          '需要 ' + ref.first + ' 至 ' + ref.last + ' 年本机日历中的有效交易日。',
        )
        day = date
        code = marketCode(r.ts_code, day)
      }
      requireValue(day === date && marketCode(r.ts_code, date) === code, '请先按证券和交易日拆分文件。')
      requireValue(m[1] + 'T' + time + ':00' <= localNow, '时间晚于本机的北京时间。')
      requireValue(
        expected.has(time) || extraSlots.includes(time),
        '时刻不在本次分钟末标签范围内，午休不计。',
      )
      requireValue(!byTime.has(time), '同一时刻重复，另见第 ' + (byTime.get(time)?.line ?? 0) + ' 行。')
      const b = fields(r, false)
      const closing = time === '14:58' || time === '14:59'
      byTime.set(time, { ...b, time, line: i + 2, start: expected.get(time) ?? null, closing })
    } catch (error) {
      throw Error('分钟第 ' + (i + 2) + ' 行。' + error.message)
    }
  }
  const slots = [...expected.keys(), ...extraSlots].sort().map(time => ({
    time,
    start: expected.get(time) ?? null,
    bar: byTime.get(time) ?? null,
  }))
  const missing = slots.filter(s => s.start && !s.bar).map(s => s.time)
  const records = [...byTime.values()].sort((a, b) => (a.time < b.time ? -1 : 1))
  const optional = records.filter(b => !b.start)
  const zeros = records.filter(b => b.volume === 0n)
  const outside = records.filter(b => b.outside)
  const blocks = []
  if (missing.length) blocks.push('参考时点缺 ' + missing.length + ' 个。缺行没有按零成交补齐。')
  if (outside.length)
    blocks.push(outside.length + ' 行成交额超出最低价和最高价对应的范围。请核对单位、舍入和复权口径。')
  if (records.some(b => b.closing && b.volume > 0n))
    blocks.push('14:58 或 14:59 有成交。需先核对收盘竞价分段，保留原值。')
  const main = records.filter(b => b.start)
  if (!main.some(b => b.volume > 0n)) blocks.push('参考时点没有正成交记录。')
  if (dayText !== null && localNow.slice(0, 10).replaceAll('-', '') === day)
    requireValue(localNow.slice(11, 19) >= '15:00:00', '当日尚未收盘，暂不对照日线。')
  const daily = dayText === null ? null : readDay(dayText, code, day)
  const variants = []
  if (!blocks.length) {
    const plain = total(main)
    variants.push({ caption: '不计 09:30', result: plain })
    if (byTime.has('09:30'))
      variants.push({ caption: '计入 09:30', result: total([byTime.get('09:30'), ...main]) })
    for (const v of variants) {
      v.diffs = daily ? valueKeys.filter(k => v.result[k] !== daily[k]) : null
    }
  }
  return {
    code,
    day,
    slots,
    records,
    optional,
    zeros,
    outside,
    missing,
    blocks,
    daily,
    variants,
    expected: expected.size,
  }
}

function decimal(n, digits = 2) {
  const v = n.toString().padStart(digits + 1, '0')
  return digits ? v.slice(0, -digits) + '.' + v.slice(-digits) : v
}

function example(ref, kind = 'complete') {
  requireValue(['complete', 'gap', 'auction', 'unit'].includes(kind), '请选择内置练习。')
  const code = '304999.SZ',
    day = '2025-12-26'
  const main = ref.pairs.map(([, time], n) => {
    const open = 1195n + BigInt(n % 17)
    const close = time === '15:00' ? 1210n : open + 1n
    const high = time === '15:00' ? 1210n : close + 1n
    const low = time === '15:00' ? 1210n : open - 1n
    const volume = 100n * BigInt(1 + (n % 9))
    return {
      time,
      open: time === '15:00' ? 1210n : open,
      high,
      low,
      close,
      volume,
      amount: close * volume,
    }
  })
  const boundary = (time, p, v) => ({
    time,
    open: p,
    close: p,
    low: p,
    high: p,
    volume: v,
    amount: p * v,
  })
  const parts = [
    boundary('09:30', 1200n, 500n),
    ...main,
    boundary('14:58', 1210n, kind === 'auction' ? 400n : 0n),
    boundary('14:59', 1210n, 0n),
  ]
    .filter(b => kind !== 'gap' || b.time !== '10:32')
    .sort((a, b) => (a.time < b.time ? 1 : -1))
  const rows = parts.map(b =>
    [
      code,
      day + ' ' + b.time + ':00',
      decimal(b.close),
      decimal(b.open),
      decimal(b.high),
      decimal(b.low),
      b.volume.toString(),
      decimal(kind === 'unit' && b.time === '10:32' ? b.amount * 1000n : b.amount),
    ].join(','),
  )
  const d = total(main)
  const line = [
    code,
    day.replaceAll('-', ''),
    decimal(d.open),
    decimal(d.high),
    decimal(d.low),
    decimal(d.close),
    decimal(d.volume, 2),
    decimal(d.amount, 5),
  ].join(',')
  return {
    minutes: [minuteFields.join(','), ...rows, ''].join('\n'),
    daily: [dayFields.join(','), line, ''].join('\n'),
  }
}

export const audit = Object.freeze({
  analyse,
  example,
  minuteFields,
  dayFields,
  valueKeys,
  decimal,
  cap,
})
