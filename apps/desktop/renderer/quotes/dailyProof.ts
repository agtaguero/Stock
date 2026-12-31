import {
  aShareSymbol,
  quoteSession,
  shanghaiStamp,
  type OnlineBar,
  type OnlineQuote,
} from '@stock/contracts'
import { adjacent } from './calendar'

export const dailyProofHeader = 'date,code,open,high,low,close,preclose,volume,adjustflag,tradestatus'
export const dailyProofLimit = 256 * 1024
const required = dailyProofHeader.split(',')
const numeric = ['turn', 'pctChg', 'peTTM', 'pbMRQ', 'psTTM', 'pcfNcfTTM']
const allowed = new Set([...required, ...numeric, 'amount', 'isST'])
const day = 86400000
const labels = { open: '开', high: '高', low: '低', last: '收' } as const
const prices = Object.keys(labels) as (keyof typeof labels)[]
type Values = Record<keyof typeof labels, number>
type Observation = Values & {
  line: number
  halted: boolean
  pre: number | null
}

export class DailyProofError extends Error {}
function invalid(line: number, reason: string): never {
  throw new DailyProofError('第 ' + line + ' 行' + reason + '。未采用该文件。')
}
function cells(raw: string, line: number) {
  if (raw.length > 512) invalid(line, '过长')
  return raw.split(',').map(v => {
    if (!v.includes('"')) return v
    if (!/^"[^"]*"$/.test(v)) invalid(line, '引号格式有误')
    return v.slice(1, -1)
  })
}
function dateValid(iso: string) {
  return (
    /^\d{4}-\d\d-\d\d$/.test(iso) &&
    Number.isFinite(Date.parse(iso)) &&
    new Date(iso).toISOString().slice(0, 10) === iso &&
    quoteSession(iso) === true
  )
}
// BaoStock daily prices may carry four decimal places. No rounding to fēn.
function scaled(value: string, line: number, amount = false) {
  const parts = /^(0|[1-9]\d{0,17})(?:\.(\d{1,4}))?$/.exec(value)
  if (!parts) invalid(line, '金额需要普通十进制数，最多四位小数')
  const n = BigInt(parts[1] + (parts[2] ?? '').padEnd(4, '0'))
  if (!amount && (n <= 0n || n >= 10_000_000_000_000n)) invalid(line, '价格须为正且不超范围')
  return n
}
function decode(bytes: Uint8Array, symbol: string, before: string) {
  if (!bytes.length || bytes.length > dailyProofLimit)
    throw new DailyProofError('请选择 256 KiB 以内的非空日线 CSV。')
  let content: string
  try {
    content = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new DailyProofError('日线表需要 UTF-8 编码。')
  }
  const lines = content.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n')
  if (lines.length < 2 || lines.length > 513)
    throw new DailyProofError('日线表需要表头和 1 至 512 条记录。')
  const header = cells(lines[0], 1)
  if (
    new Set(header).size !== header.length ||
    !required.every(k => header.includes(k)) ||
    header.some(k => !allowed.has(k))
  )
    invalid(1, '表头与日线模板不符')
  const entries = new Map<string, Observation>()
  for (let i = 1; i < lines.length; i++) {
    const line = i + 1,
      values = cells(lines[i], line)
    if (values.length !== header.length) invalid(line, '列数与表头不符')
    const get = (k: string) => values[header.indexOf(k)] ?? ''
    const code = /^(sh|sz)\.(\d{6})$/i.exec(get('code'))
    if (!code || aShareSymbol(code[2] + '.' + code[1]) !== symbol)
      invalid(line, '股票与查询代码或市场不同')
    const date = get('date')
    if (!dateValid(date) || date >= before) invalid(line, '须为已核实且早于原价请求日的开市日')
    if (entries.has(date)) invalid(line, '交易日重复')
    if (get('adjustflag') !== '3' || !/^[01]$/.test(get('tradestatus')))
      invalid(line, '需要不复权标记 3 和交易状态 0 或 1')
    const price = (k: string) => Number(scaled(get(k), line))
    const open = price('open'),
      high = price('high'),
      low = price('low'),
      last = price('close')
    const pre = get('preclose') ? price('preclose') : null
    if (low > Math.min(open, last) || high < Math.max(open, last)) invalid(line, '开收超出高低范围')
    if (!/^(0|[1-9]\d{0,17})$/.test(get('volume'))) invalid(line, '股数需要非负整数')
    const volume = BigInt(get('volume'))
    const amount = get('amount') ? scaled(get('amount'), line, true) : null
    const halted = get('tradestatus') === '0'
    if (halted) {
      if (
        volume !== 0n ||
        (amount !== null && amount !== 0n) ||
        low !== high ||
        (pre !== null && pre !== last)
      )
        invalid(line, '停牌标记与量价或前收矛盾')
    } else if (
      volume === 0n ||
      (amount !== null && (amount < volume * BigInt(low) || amount > volume * BigInt(high)))
    )
      invalid(line, '成交量或成交额与交易记录矛盾')
    if (
      !/^[01]?$/.test(get('isST')) ||
      numeric.some(k => get(k) && !/^-?\d{1,18}(\.\d{1,12})?$/.test(get(k)))
    )
      invalid(line, '选填列格式有误')
    entries.set(date, { line, open, high, low, last, pre, halted })
  }
  return entries
}
export function price4(n: number | null | undefined, signed = false) {
  if (n == null) return '—'
  const tail = String(Math.abs(n) % 10000)
    .padStart(4, '0')
    .replace(/(\d{2}.*?)0+$/, '$1')
  return (n < 0 ? '−' : signed && n > 0 ? '+' : '') + Math.floor(Math.abs(n) / 10000) + '.' + tail
}
function change(last: number, pre: number) {
  const abs = BigInt(Math.abs(last - pre)) * 10000n
  const bp = (2n * abs + BigInt(pre)) / (2n * BigInt(pre))
  if (bp === 0n && last !== pre) return last > pre ? '涨幅不足 0.01%' : '跌幅不足 0.01%'
  return (
    (last > pre ? '+' : last < pre ? '−' : '') +
    String(bp / 100n) +
    '.' +
    String(bp % 100n).padStart(2, '0') +
    '%'
  )
}
function normalized(bar: OnlineBar): Values {
  function field(n: number) {
    const fen = Math.round(n * 100)
    if (!(n > 0 && n < 1e9) || fen / 100 !== n) throw new DailyProofError('在线原价精度待核。')
    return fen * 100
  }
  if (bar.high < Math.max(bar.open, bar.last) || bar.low > Math.min(bar.open, bar.last))
    throw new DailyProofError('在线高低价待核。')
  return { open: field(bar.open), high: field(bar.high), low: field(bar.low), last: field(bar.last) }
}
function compare(file?: Observation, bar?: OnlineBar) {
  const online = bar ? normalized(bar) : undefined
  const differing =
    online && file && !file.halted ? prices.filter(k => online[k] !== file[k]).map(k => labels[k]) : []
  const conflict = !!(
    file?.halted &&
    bar &&
    ((bar.lots ?? 0) > 0 || (bar.amount ?? 0) > 0 || bar.high !== bar.low)
  )
  const result = file?.halted
    ? conflict
      ? '停牌与量价冲突'
      : online
        ? '停牌日在线有行'
        : '仅文件标停牌'
    : !file
      ? online
        ? '仅在线'
        : '双方缺行'
      : !online
        ? '仅文件'
        : differing.length
          ? differing.join('、') + '不同'
          : '四价一致'
  return { online, differing, conflict, result }
}

// No inference from a previous online close, nor from the trading date of a later file.
export function checkDailyProof(q: OnlineQuote, bytes: Uint8Array) {
  const e = q.evidence
  if (
    e.scope !== 'personal-display' ||
    e.source !== 'ashareapi/quote' ||
    e.basis !== 'unadjusted-per-guide' ||
    aShareSymbol(q.symbol) !== q.symbol ||
    ![e.requestedAt, q.receivedAt, e.checkedAt].every(
      n => Number.isSafeInteger(n) && n > 0 && n < 8640000000000000 - 86400000,
    ) ||
    e.requestedAt > q.receivedAt ||
    q.receivedAt > e.checkedAt ||
    !q.bars.length ||
    q.bars.length > 30
  )
    throw new DailyProofError('在线原价来源、代码或时钟待核。')
  const before = shanghaiStamp(e.requestedAt).slice(0, 10)
  const entries = decode(bytes, q.symbol, before)
  const quotes = new Map<string, OnlineBar>()
  let previous: string | undefined
  for (const bar of q.bars) {
    if (!dateValid(bar.date) || (previous && previous <= bar.date))
      throw new DailyProofError('在线行情日历或日期顺序待核。')
    previous = bar.date
    if (bar.date < before) quotes.set(bar.date, bar)
  }
  if (!quotes.size) throw new DailyProofError('没有早于原价请求日的历史记录。')
  const dates = [...quotes.keys()]
  const end = dates[0],
    start = dates.at(-1)!
  const row = (date: string) => {
    const file = entries.get(date)
    const data = compare(file, quotes.get(date))
    const priorDay = adjacent(date, -1)
    const prior = priorDay ? entries.get(priorDay) : undefined
    const close = prior && !prior.halted ? prior.last : null
    const delta = file && !file.halted && close !== null && file.pre !== null ? file.pre - close : null
    const rate = file && !file.halted && file.pre !== null ? change(file.last, file.pre) : '—'
    const reason = !file
      ? '未提供'
      : file.halted
        ? '标记停牌'
        : file.pre === null
          ? '缺前收'
          : !priorDay
            ? '日历待核'
            : !prior
              ? '缺上日'
              : prior.halted
                ? '上日停牌'
                : delta === 0
                  ? '相同'
                  : '前收有差'
    return { date, file, priorDay, priorClose: close, delta, rate, reason, ...data }
  }
  const rows: ReturnType<typeof row>[] = []
  for (let t = Date.parse(end); t >= Date.parse(start); t -= day) {
    const iso = new Date(t).toISOString().slice(0, 10)
    if (quoteSession(iso) === true) rows.push(row(iso))
  }
  const records = rows.filter(r => r.file)
  if (!records.length) throw new DailyProofError('文件与在线历史区间没有重合的交易日。')
  const eligible = rows.filter(r => r.delta !== null)
  return {
    before,
    start,
    end,
    rows,
    files: records.length,
    excluded: entries.size - records.length,
    skipped: q.bars.length - quotes.size,
    halted: rows.filter(r => r.file?.halted).length,
    conflicts: rows.filter(r => r.conflict).length,
    same: rows.filter(r => r.result === '四价一致').length,
    changed: eligible.filter(r => r.delta !== 0).length,
    eligible: eligible.length,
    different: rows.filter(r => r.differing.length > 0).length,
  }
}
