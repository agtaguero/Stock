import { aShareSymbol, quoteSession, shanghaiStamp } from '@stock/contracts'

export const bookBytes = 4 * 1024 * 1024
export const bookRows = 20000
export const bookHeader =
  'source,symbol,trade_date,book_at,published_at,received_at,available_at,bid_fen,ask_fen,status,basis'
const fields = bookHeader.split(',')
export const second = 1_000_000
export type BookItem = {
  line: number
  event: number
  published: number
  received: number
  visible: number
  bid: number | null
  ask: number | null
  status: 'trading' | 'halted' | 'unknown'
}

export type BookDay = {
  date: string
  symbol: string
  precision: 0 | 3 | 6
  items: BookItem[]
}

export class BookError extends Error {}

function fail(line: number, message: string): never {
  throw new BookError('第 ' + line + ' 行' + message + '。未采用该文件。')
}

function cells(row: string, line: number) {
  if (row.length > 384) fail(line, '过长')
  const parts = row.split(',')
  if (parts.length !== fields.length) fail(line, '须使用单日盘口模板的 11 列')
  return parts.map(part => {
    if (/^"[^"]*"$/.test(part)) return part.slice(1, -1)
    if (part.includes('"')) fail(line, '引号不完整')
    return part
  })
}

function header(row: string) {
  const names = cells(row, 1)
  const indices = fields.map(name => names.indexOf(name))
  if (indices.includes(-1)) fail(1, '表头不符，日线和最新价不能代替盘口')
  return indices
}

// Integer microseconds since Shanghai midnight. The file contains a single
// trade_date and all four clocks refer to that date in the same timezone.
export function bookTime(value: string): number | null {
  const found = /^([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.(\d{3}|\d{6}))?$/.exec(value)
  if (!found) return null
  const [, h, m, s, fraction = ''] = found
  return (+h * 3600 + +m * 60 + +s) * second + Number(fraction.padEnd(6, '0'))
}

function fen(value: string, line: number) {
  if (value === '') return null
  if (!/^[1-9]\d{0,8}$/.test(value)) fail(line, '买一、卖一须为正整数分，缺失请留空')
  return Number(value)
}

function checkDate(date: string, today: string, line: number) {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date ||
    date >= today ||
    quoteSession(date) !== true
  )
    fail(line, '须为早于今天且在沪深日历覆盖范围内的开市日')
}

export async function parseBook(
  raw: Uint8Array,
  now: number,
  alive: () => boolean = () => true,
): Promise<BookDay | null> {
  if (!alive()) return null
  if (!raw.length || raw.length > bookBytes) throw new BookError('请选非空且不超过 4 MiB 的盘口文件。')
  let rows: string[]
  try {
    rows = new TextDecoder('utf-8', { fatal: true }).decode(raw).split(/\r?\n/, bookRows + 3)
  } catch {
    throw new BookError('无法读取，请将模板另存为 UTF-8 CSV。')
  }
  if (rows.at(-1) === '') rows.pop()
  if (rows.length < 2 || rows.length > bookRows + 1)
    throw new BookError('只接受 1 至 20,000 行盘口数据。')
  const indices = header(rows[0])
  const today = shanghaiStamp(now).slice(0, 10)
  const items: BookItem[] = []
  let source = ''
  let symbol = ''
  let date = ''
  let precision: BookDay['precision'] = 0
  for (let i = 1; i < rows.length; i++) {
    // Yield to the renderer, including a close or replacement selection.
    if (i % 512 === 0) {
      await new Promise(resolve => setTimeout(resolve, 0))
      if (!alive()) return null
    }
    const line = i + 1
    const values = cells(rows[i], line)
    const [id, code, day, eventRaw, publishedRaw, receivedRaw, visibleRaw, bid, ask, status, basis] =
      indices.map(index => values[index])
    if (i === 1) {
      checkDate(day, today, line)
      if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,23}$/.test(id)) fail(line, '来源请填短代号，如 L1')
      if (code !== 'TEST19' && aShareSymbol(code) !== code) fail(line, '请使用带市场后缀的沪深 A 股代码')
      source = id
      symbol = code
      date = day
      precision = eventRaw.length === 8 ? 0 : eventRaw.length === 12 ? 3 : 6
    }
    if (id !== source || code !== symbol || day !== date) fail(line, '与首行的来源、证券或交易日不一致')
    if (basis !== 'raw') fail(line, '只接受原价盘口 raw')
    if (status !== 'trading' && status !== 'halted' && status !== 'unknown')
      fail(line, '交易状态不在模板范围内')
    const times = [eventRaw, publishedRaw, receivedRaw, visibleRaw]
    const [event, published, received, visible] = times.map(bookTime)
    if (
      event === null ||
      published === null ||
      received === null ||
      visible === null ||
      times.some(value => value.length !== (precision === 0 ? 8 : precision + 9))
    )
      fail(line, '四个上海时刻均须完整且精度与首行一致')
    if (event > published || published > received || received > visible)
      fail(line, '盘口、发布、接收和可用时刻倒置')
    items.push({
      line,
      event,
      published,
      received,
      visible,
      bid: fen(bid, line),
      ask: fen(ask, line),
      status,
    })
  }
  items.sort((a, b) => a.visible - b.visible)
  return alive() ? { date, symbol, precision, items } : null
}

export async function readBook(file: File, alive: () => boolean): Promise<BookDay | null> {
  if (!alive()) return null
  if (!/\.csv$/i.test(file.name) || file.size < 1 || file.size > bookBytes)
    throw new BookError('请选择非空的单日盘口 CSV，最多 4 MiB。')
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes.byteLength !== file.size) throw new BookError('文件大小发生变化，请重选。')
  return parseBook(bytes, Date.now(), alive)
}
