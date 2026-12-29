// A narrow reconciliation of an unadjusted Shenzhen pair with a published cash-only event.
// All money uses integer fen or 10^-13 yuan. No floating-point conversion before rounding.
const unit = 10n ** 13n
const fen = unit / 100n
const limit = 384 * 1024

function requireValid(condition, message) {
  if (!condition) throw new Error(message)
}

function decimal(value, digits, name) {
  requireValid(
    typeof value === 'string' && /^\d{1,16}(?:\.\d{1,12})?$/.test(value),
    name + '须为普通数字，不能包含单位、公式、千分位或指数。',
  )
  const [whole, fraction = ''] = value.split('.')
  requireValid(!/[1-9]/.test(fraction.slice(digits)), name + '的小数精度超出支持范围。')
  const x = BigInt(whole + fraction.slice(0, digits).padEnd(digits, '0'))
  requireValid(x > 0n, name + '须大于零。')
  return x
}
function cashText(v, digits = 2, variable = false) {
  const raw = (v < 0n ? -v : v).toString().padStart(digits + 1, '0')
  const part = raw.slice(-digits)
  return (
    (v < 0n ? '-' : '') +
    raw.slice(0, -digits) +
    '.' +
    (variable ? part.replace(/0+$/, '').padEnd(2, '0') : part)
  )
}
function quote(s, label) {
  const cents = decimal(s, 2, label)
  requireValid(cents <= 9007199254740991n, label + '超出日线支持范围。')
  return cents
}
function signed(v) {
  return (v > 0n ? '+' : '') + cashText(v)
}
function percent(now, prior) {
  const diff = now - prior
  const n = (diff < 0n ? -diff : diff) * 10000n
  const rounded = (2n * n + prior) / (2n * prior)
  return signed(diff < 0n ? -rounded : rounded) + '%'
}
function symbol(input) {
  const code = typeof input === 'string' ? input.trim().toUpperCase() : ''
  const n = code.slice(0, 6)
  requireValid(
    /^\d{6}\.SZ$/.test(code) &&
      ((n >= '000001' && n <= '000999') ||
        (n >= '001200' && n <= '004999') ||
        (n >= '300000' && n <= '309799')),
    '仅核对深市 A 股。代码须含六位数字和 .SZ。',
  )
  return code
}
function dateKey(date, field) {
  requireValid(
    typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date),
    field + '请按年、月、日填写。',
  )
  const timestamp = Date.parse(date + 'T00:00:00Z')
  requireValid(
    Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date,
    field + '不是有效日期。',
  )
  return date.replaceAll('-', '')
}
function latest(now) {
  const local = new Date(now + 8 * 3600000)
  if (local.getUTCHours() < 15) local.setUTCDate(local.getUTCDate() - 1)
  return local.toISOString().slice(0, 10).replaceAll('-', '')
}
function event(input, calendar, now) {
  const code = symbol(input.code)
  const notice = dateKey(input.notice, '公告日期')
  const record = dateKey(input.record, '股权登记日')
  const ex = dateKey(input.ex, '除息日')
  const pos = calendar.sessions.indexOf(record)
  requireValid(
    pos >= 0 && calendar.sessions[pos + 1] === ex,
    '登记日与除息日须为日历内相邻的交易日，按先后填写。停牌或特殊安排请另查。',
  )
  requireValid(notice <= record, '实施公告晚于登记日，不能用事后资料代替当时的公告。')
  requireValid(ex <= latest(now), '除息日尚未收盘，请核对日期和本机时间。')
  return { code, record, ex }
}
function parseColumns(source) {
  requireValid(
    typeof source === 'string' && source.length > 0 && source.length <= limit,
    '请选择 384 KiB 以内的 UTF-8 日线 CSV。',
  )
  const lines = source
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n$/, '')
    .split('\n')
  requireValid(lines.length >= 3 && lines.length <= 513, '日线文件需要表头和 2 至 512 条数据。')
  const rows = lines.map((line, i) => {
    requireValid(
      line.length > 0 && line.length <= 2048 && /^[\x20-\x7e]+$/.test(line),
      '第 ' + (i + 1) + ' 行为空、过长或不是普通英文列名与数字。',
    )
    return line.split(',').map(raw => {
      const v = raw.trim()
      requireValid(/^(?:[^"]*|"[^"]*")$/.test(v), '请检查 CSV 双引号，不支持跨行或含逗号的单元格。')
      return v.replace(/^"|"$/g, '')
    })
  })
  const header = rows.shift()
  const ts = header.includes('ts_code')
  const required = ts
    ? ['ts_code', 'trade_date', 'close', 'pre_close', 'vol']
    : ['date', 'code', 'close', 'preclose', 'volume', 'adjustflag', 'tradestatus']
  const allowed = new Set([
    ...required,
    'open',
    'high',
    'low',
    'amount',
    ...(ts
      ? ['change', 'pct_chg', 'ah_vol', 'ah_amount']
      : ['turn', 'pctChg', 'peTTM', 'pbMRQ', 'psTTM', 'pcfNcfTTM', 'isST']),
  ])
  requireValid(
    header.length === new Set(header).size &&
      header.every(k => allowed.has(k)) &&
      required.every(k => header.includes(k)),
    '请保留一份日线表头和文件前收列。仅支持指定的 Tushare 或 BaoStock 列。',
  )
  return { ts, header, rows }
}
function extract(source, claim, calendar, now = Date.now()) {
  const { code, record, ex } = event(claim, calendar, now)
  const { ts, header, rows } = parseColumns(source)
  const found = new Map()
  const sessions = new Set(calendar.sessions)
  const latestDay = latest(now)
  for (const row of rows) {
    requireValid(row.length === header.length, '每行都要与表头列数相同。')
    const obj = Object.fromEntries(header.map((k, i) => [k, row[i]]))
    const sec = ts ? obj.ts_code : obj.code.replace(/^sz\.(\d{6})$/i, '$1.SZ')
    requireValid(
      (ts || /^sz\.\d{6}$/i.test(obj.code)) && symbol(sec) === code,
      '请只选择与公告同代码的日线文件。',
    )
    const day = ts ? obj.trade_date : dateKey(obj.date, '日线日期')
    requireValid(sessions.has(day) && day <= latestDay, '文件中有日期超出已收盘的交易日范围。')
    requireValid(!found.has(day), '同一交易日有重复记录，请先在桌面核对版本。')
    if (!ts) requireValid(obj.adjustflag === '3', 'BaoStock 必须为未复权，即 adjustflag 为 3。')
    if (day === record || day === ex) {
      requireValid(ts || obj.tradestatus === '1', '登记日和除息日都必须有交易。')
      const volume = decimal(ts ? obj.vol : obj.volume, ts ? 2 : 0, '成交股数')
      requireValid(volume <= 9007199254740991n, '成交股数超出日线支持范围。')
      quote(obj.close, '文件收盘')
      if (day === ex) quote(ts ? obj.pre_close : obj.preclose, '文件前收')
    }
    found.set(day, obj)
  }
  requireValid(
    found.has(record) && found.has(ex),
    '日线文件未同时包含登记日和除息日。不会用邻近日期替代。',
  )
  return {
    old: found.get(record).close,
    ref: found.get(ex)[ts ? 'pre_close' : 'preclose'],
    end: found.get(ex).close,
    source: ts ? 'Tushare' : 'BaoStock',
  }
}
function reconcile(input, calendar, now = Date.now()) {
  event(input, calendar, now)
  requireValid(
    input.mode === 'standard' || input.mode === 'specified',
    '请确认分派方案。送转、配股、股本变化和口径不明的事件不在本页计算。',
  )
  requireValid(input.confirmed === true, '先核对证券、交易状态、未复权口径和实施公告。')
  const prev = quote(input.old, '登记日收盘')
  const ref = quote(input.ref, '除息日文件前收')
  const end = quote(input.end, '除息日收盘')
  // Per ten may contain twelve decimal places. Preserve the extra place after division.
  const per =
    input.mode === 'standard'
      ? decimal(input.ten, 12, '每 10 股含税派息')
      : decimal(input.stated, 12, '公告指定每股红利') * 10n
  const exact = prev * fen - per
  requireValid(exact > 0n, '派息金额不能达到或超过登记日收盘价，请先核对单位。')
  const rounded = (exact + fen / 2n) / fen
  requireValid(rounded > 0n, '舍入后参考价不足一分，暂停核对。')
  return {
    same: ref === rounded,
    delta: signed(ref - rounded),
    raw: signed(ref - prev),
    per: cashText(per, 13, true),
    exact: cashText(exact, 13, true),
    rounded: cashText(rounded),
    tie: exact % fen === fen / 2n,
    prev: cashText(prev),
    ref: cashText(ref),
    end: cashText(end),
    byFile: percent(end, ref),
    byClose: percent(end, prev),
  }
}
export const audit = Object.freeze({ extract, reconcile, limit })
