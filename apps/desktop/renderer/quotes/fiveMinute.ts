// Local, unadjusted five-minute intervals labelled by their Shanghai end time.
import { aShareSymbol, quoteSession, shanghaiStamp, type OnlineQuote } from '@stock/contracts'
import { BarFileError, cells, dateValid, historyRows, invalid, normalized, scaled } from './barFile'

export const fiveHeader = 'date,time,code,open,high,low,close,volume,amount,adjustflag'
export const fiveLimit = 4 * 1024 * 1024
export const maxSessions = 250
const maxLines = 48 * maxSessions
const fieldNames = fiveHeader.split(',')
const pad = (n: number) => String(n).padStart(2, '0')
export const ends = Array.from({ length: 48 }, (_, i) => {
  const minutes = (i < 24 ? 570 : 780) + 5 * ((i % 24) + 1)
  return pad(Math.floor(minutes / 60)) + ':' + pad(minutes % 60)
})
type Candle = {
  line: number
  open: number
  high: number
  low: number
  last: number
  shares: bigint
  amount: bigint | null
}
export type Interval = Candle | null
export type FiveDay = {
  date: string
  slots: Interval[]
  due: number
  missing: number
  empty: number
  present: number
  shares: bigint
  amount: bigint | null
  range: { max: number; min: number } | null
  daily: { open: number; high: number; low: number; last: number } | null
}
export type FiveFile = {
  symbol: string
  days: FiveDay[]
  rows: number
  at: number
  uncertainPeriod: boolean
}

function summarize(date: string, slots: Interval[], stamp: string): FiveDay {
  const values = slots.filter((s): s is Candle => s !== null)
  const due = date === stamp.slice(0, 10) ? ends.filter(t => t <= stamp.slice(11, 16)).length : 48
  const traded = values.filter(v => v.shares > 0n)
  const empty = values.length - traded.length
  const low = Math.min(...traded.map(v => v.low))
  const high = Math.max(...traded.map(v => v.high))
  return {
    date,
    slots,
    due,
    missing: due - values.length,
    empty,
    present: values.length,
    shares: values.reduce((s, v) => s + v.shares, 0n),
    amount:
      values.length && values.every(v => v.amount !== null)
        ? values.reduce((s, v) => s + v.amount!, 0n)
        : null,
    range: traded.length ? { min: low, max: high } : null,
    daily:
      values.length === 48 && !empty ? { open: values[0].open, high, low, last: values[47].last } : null,
  }
}

function interval(values: string[], line: number, index: Map<string, number>, stamp: string) {
  if (values.length !== fieldNames.length) invalid(line, '列数与表头不符')
  const get = (s: string) => values[index.get(s)!]
  const code = /^(sh|sz)\.(\d{6})$/i.exec(get('code'))
  const symbol = code && aShareSymbol(code[2] + '.' + code[1])
  if (!symbol) invalid(line, '需要带市场的沪深股票代码')
  const date = get('date'),
    time = get('time')
  if (!dateValid(date) || date > stamp.slice(0, 10))
    invalid(line, '日期须为已核对的开市日且不能晚于读取日')
  if (!/^\d{12}00000$/.test(time) || !time.startsWith(date.replaceAll('-', '')))
    invalid(line, '结束时间须与日期一致，精确到整分')
  const end = time.slice(8, 10) + ':' + time.slice(10, 12)
  const slot = ends.indexOf(end)
  if (slot < 0) invalid(line, '不是约定的五分钟结束时刻')
  if (date + ' ' + end > stamp.slice(0, 16)) invalid(line, '区间在本机读取时尚未结束')
  if (get('adjustflag') !== '3') invalid(line, '只接受不复权标记 3')
  const price = (name: string) => Number(scaled(get(name), line))
  const open = price('open'),
    high = price('high'),
    low = price('low'),
    last = price('close')
  if (open > high || last > high || open < low || last < low) invalid(line, '开收超出高低范围')
  if (!/^(0|[1-9]\d{0,17})$/.test(get('volume'))) invalid(line, '股数须为非负整数')
  const shares = BigInt(get('volume'))
  const amount = get('amount') ? scaled(get('amount'), line, true) : null
  if (shares === 0n && low !== high) invalid(line, '零成交与价格区间矛盾')
  if (amount !== null && (amount < BigInt(low) * shares || amount > BigInt(high) * shares))
    invalid(line, '成交额与股数、价格区间矛盾')
  return { symbol, date, slot, bar: { line, open, high, low, last, shares, amount } }
}

export async function parseFive(
  bytes: Uint8Array,
  at: number,
  checkpoint?: () => Promise<void>,
): Promise<FiveFile> {
  if (!Number.isSafeInteger(at) || at <= 0 || at >= 8640000000000000 - 86400000)
    throw new BarFileError('本机时间待核。')
  if (!bytes.length || bytes.length > fiveLimit) throw new BarFileError('请选择 4 MiB 以内的非空 CSV。')
  const stamp = shanghaiStamp(at)
  if (!/^\d{4}-\d{2}-\d{2} /.test(stamp)) throw new BarFileError('本机时间待核。')
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new BarFileError('需要 UTF-8 编码的五分钟表。')
  }
  const lines = text
    .replace(/\r\n/g, '\n')
    .replace(/\n$/, '')
    .split('\n', maxLines + 2)
  if (lines.length < 2 || lines.length > maxLines + 1)
    throw new BarFileError('需要表头及 1 至 12,000 行五分钟记录。')
  const header = cells(lines[0], 1)
  if (header.length !== fieldNames.length || !fieldNames.every(f => header.includes(f)))
    invalid(1, '表头与五分钟模板不符')
  const index = new Map(header.map((k, i) => [k, i]))
  const file = new Map<string, Interval[]>()
  let symbol = ''
  // A very sparse export can be indistinguishable from 15-, 30- or 60-minute bars.
  let uncertainPeriod = true
  for (let i = 1; i < lines.length; i++) {
    if (checkpoint && i % 256 === 0) await checkpoint()
    const line = i + 1
    const item = interval(cells(lines[i], line), line, index, stamp)
    if (symbol && symbol !== item.symbol) invalid(line, '有多只股票，请分别导出')
    symbol = item.symbol
    if ((item.slot + 1) % 3 !== 0) uncertainPeriod = false
    const slots = file.get(item.date) ?? Array<Interval>(48).fill(null)
    if (slots[item.slot]) invalid(line, '同日时段重复')
    slots[item.slot] = item.bar
    file.set(item.date, slots)
  }
  const dates = [...file.keys()].sort()
  const days: FiveDay[] = []
  for (let ms = Date.parse(dates[0]); ms <= Date.parse(dates.at(-1)!); ms += 86400000) {
    const date = new Date(ms).toISOString().slice(0, 10)
    if (quoteSession(date) !== true) continue
    days.push(summarize(date, file.get(date) ?? Array<Interval>(48).fill(null), stamp))
    if (days.length > maxSessions)
      throw new BarFileError('含中间缺失日最多 250 个开市日，请缩短导出范围。')
  }
  return { symbol, days, rows: lines.length - 1, at, uncertainPeriod }
}

const names = { open: '开', high: '高', low: '低', last: '收' } as const
export function compareFive(file: FiveFile, day: FiveDay, quote?: OnlineQuote) {
  if (!file.days.includes(day)) throw new BarFileError('所选日期与文件不符。')
  if (!quote) return { note: '没有选中的在线原价，仅查看文件。' }
  if (file.symbol !== quote.symbol) return { note: '当前报价与文件代码不同，不比较。' }
  if (quote.evidence.checkedAt > file.at) return { note: '在线核验晚于文件读取时刻，不比较。' }
  if (day.date === shanghaiStamp(file.at).slice(0, 10))
    return { note: '读取当日仅查看区间，日线仍可能变化。' }
  if (!day.daily) return { note: '缺段或有零成交，未合成四价。' }
  try {
    const { quotes, before } = historyRows(quote)
    const matched = quotes.get(day.date)
    if (!matched || day.date >= before) return { note: '当前在线历史中没有可比的同日原价。' }
    const online = normalized(matched)
    const daily = day.daily
    const different = (Object.keys(names) as (keyof typeof names)[])
      .filter(k => online[k] !== daily[k])
      .map(k => names[k])
    return {
      note: different.length ? different.join('、') + '与原价不同' : '同日开高低收一致',
      different,
      online,
    }
  } catch {
    return { note: '在线原价或时钟待核，未作比较。' }
  }
}
