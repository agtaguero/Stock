import { closingIndices, quoteSession, type ClosingKind, type ClosingFigures } from '@stock/contracts'

type Row = Record<string, unknown>
function row(v: unknown): v is Row {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}
function validDate(s: string) {
  const t = Date.parse(s)
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s
}

// Only read the date declaration from the text. Never render markup, guess from
// unrelated digits in the tables, or use the server's request date as a quote date.
function dates(data: Row, until: string) {
  if (typeof data.data !== 'string') return null
  const lines = data.data.split(/\r?\n/).filter(v => v.includes('数据日期'))
  if (lines.length !== 1) return null
  const match =
    /^> 数据日期 `(\d{4}-\d{2}-\d{2})`(?:（请求日期 (\d{4}-\d{2}-\d{2})，后[\u4e00-\u9fff]{1,6}数据日期）)?(?: · [\u4e00-\u9fff]{1,8} [0-9]{1,4} 个)?$/.exec(
      lines[0].trimEnd(),
    )
  if (!match) return null
  const sessionDate = match[1],
    serviceDay = match[2] ?? null
  if (!validDate(sessionDate) || quoteSession(sessionDate) !== true || sessionDate > until) return null
  if (serviceDay !== null && (!validDate(serviceDay) || serviceDay < sessionDate || serviceDay > until))
    return null
  for (const key of ['date', 'trade_date', 'data_date', 'session_date', 'trading_day']) {
    if (Object.hasOwn(data, key) && data[key] !== sessionDate) return null
  }
  if (Object.hasOwn(data, 'request_date') && data.request_date !== serviceDay) return null
  return { sessionDate, serviceDay }
}

function table(raw: unknown) {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 100) return null
  const rows = new Map<string, Row>()
  for (const entry of raw) {
    if (
      !row(entry) ||
      typeof entry.指标 !== 'string' ||
      !entry.指标 ||
      entry.指标.length > 80 ||
      rows.has(entry.指标)
    )
      return null
    rows.set(entry.指标, entry)
  }
  return rows
}
type Table = Map<string, Row>

function figure(value: unknown, points: boolean) {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,8})(?:\.\d{1,8})?$/.test(value)) return null
  if (points && !/^\d+(?:\.\d{1,4}0{0,4})?$/.test(value)) return null
  return Number(value) > 0 ? value : null
}
function trade(rows: Table, market: Table): ClosingFigures | null {
  const turnoverYi = figure(market.get('两市成交额(亿)')?.数值, false)
  if (!turnoverYi) return null
  const indices: Extract<ClosingFigures, { kind: 'trade' }>['indices'] = []
  for (const name of closingIndices) {
    const close = figure(rows.get('收盘')?.[name], true)
    const high = figure(rows.get('最高')?.[name], true)
    const low = figure(rows.get('最低')?.[name], true)
    if (!close || !high || !low || Number(low) > Number(close) || Number(close) > Number(high))
      return null
    indices.push({ name, close, high, low })
  }
  return { kind: 'trade', turnoverYi, indices }
}

function distribution(rows: Table): ClosingFigures | null {
  const count = (key: string) => {
    const v = rows.get('A股' + key + '股票数')?.数值
    return typeof v === 'string' && /^(?:0|[1-9]\d{0,5})$/.test(v) ? Number(v) : null
  }
  const total = count(''),
    up = count('上涨'),
    down = count('下跌'),
    flat = count('平盘')
  const limitUp = count('涨停'),
    limitDown = count('跌停')
  if (
    !total ||
    up === null ||
    down === null ||
    flat === null ||
    limitUp === null ||
    limitDown === null ||
    up + down + flat !== total ||
    limitUp > up ||
    limitDown > down
  )
    return null
  for (const [name, value] of [
    ['上涨', up],
    ['下跌', down],
    ['涨停', limitUp],
    ['跌停', limitDown],
  ] as const) {
    const percent = rows.get('A股' + name + '股票比例(%)')?.数值
    if (
      typeof percent !== 'string' ||
      !/^(?:0|[1-9]\d{0,2})(?:\.\d{1,8})?$/.test(percent) ||
      Number(percent) > 100 ||
      Math.abs(Number(percent) - (100 * value) / total) > 0.01000001
    )
      return null
  }
  return { kind: 'updown', total, up, flat, down, limitUp, limitDown }
}

export function closingReport(data: Row, kind: ClosingKind, until: string) {
  if (
    data.endpoint !== 'market-overview' ||
    (data.type !== undefined && data.type !== kind) ||
    !Array.isArray(data.tables) ||
    data.tables.length !== (kind === 'trade' ? 2 : 1)
  )
    return null
  const date = dates(data, until)
  const structured = table(data.structured),
    primary = table(data.tables[0])
  if (!date || !structured || !primary || structured.size !== primary.size) return null
  const totals = kind === 'trade' ? table(data.tables[1]) : null
  const read = (items: Table) =>
    kind === 'updown' ? distribution(items) : totals && trade(items, totals)
  const figures = read(structured),
    duplicate = read(primary)
  if (!figures || !duplicate || JSON.stringify(figures) !== JSON.stringify(duplicate)) return null
  return { ...date, ...figures }
}
