import { aShareSymbol, quoteSession, type OnlineBar, type OnlineQuote } from '@stock/contracts'
import {
  BarFileError as DailyProofError,
  invalid,
  cells,
  dateValid,
  scaled,
  normalized,
  historyRows,
} from './barFile'
export { BarFileError as DailyProofError, price4 } from './barFile'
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
  const { quotes, before } = historyRows(q)
  const entries = decode(bytes, q.symbol, before)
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
