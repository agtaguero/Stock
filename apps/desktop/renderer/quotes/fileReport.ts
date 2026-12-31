import { shanghaiStamp, type QuoteEvidence } from '@stock/contracts'

export const reasons: Record<string, string> = {
  missing_event_at: '缺成交时刻',
  missing_published_at: '缺发布时刻',
  missing_received_at: '缺采集端接收时刻',
  missing_available_at: '缺采集端可用时刻',
  missing_last_fen: '缺价格',
  missing_pre_close_fen: '缺昨收基准',
  unknown_status: '个股状态未知',
  halted: '标记停牌',
  unknown_basis: '复权口径未知',
  adjusted: '已复权',
  calendar_unverified: '交易日历待核',
  outside_regular_match: '超出常规竞价成交时段',
  same_event_time: '同一成交时刻有多条记录',
  same_available_time: '同一可用时刻有多条记录',
  late_older_event: '旧事件较晚到达',
}

export function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
}

function known(value: unknown): value is string {
  return typeof value === 'string' && Object.hasOwn(reasons, value)
}

// The local service emits ISO timestamps with the Shanghai offset. Compare
// the original microseconds too, even though the display is in seconds.
export function localClock(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{6})?\+08:00$/.test(value))
    return null
  const ms = Date.parse(value)
  if (!Number.isFinite(ms) || shanghaiStamp(ms) !== value.slice(0, 19).replace('T', ' ')) return null
  return value.slice(0, 19) + (value[19] === '.' ? value.slice(20, 26) : '000000')
}

// No free-form issue text or file contents are accepted in the result.
export function validReport(value: unknown): value is QuoteEvidence {
  if (!value || typeof value !== 'object') return false
  const report = value as Partial<QuoteEvidence>
  const { rows, symbols, sources, complete_rows, max_reported_delay_us, issues, examples } = report
  if (!integer(rows, 1, 20000) || !integer(complete_rows, 0, rows)) return false
  const missing = rows - complete_rows
  const received = localClock(report.file_received_at)
  const checked = localClock(report.file_checked_at)
  if (
    !integer(sources, 1, rows) ||
    !integer(symbols, 1, rows) ||
    (complete_rows > 0
      ? !integer(max_reported_delay_us, 0, Number.MAX_SAFE_INTEGER)
      : max_reported_delay_us !== null) ||
    !received ||
    !checked ||
    received > checked ||
    !Array.isArray(issues) ||
    !Array.isArray(examples) ||
    issues.length > Object.keys(reasons).length ||
    examples.length !== Math.min(6, missing)
  )
    return false
  const listed = new Set<string>()
  let occurrences = 0
  for (const pair of issues) {
    if (
      !Array.isArray(pair) ||
      pair.length !== 2 ||
      !known(pair[0]) ||
      listed.has(pair[0]) ||
      !integer(pair[1], 1, missing)
    )
      return false
    listed.add(pair[0])
    occurrences += pair[1]
  }
  const lines = new Set<number>()
  for (const pair of examples) {
    if (
      !Array.isArray(pair) ||
      pair.length !== 2 ||
      !integer(pair[0], 2, rows + 1) ||
      lines.has(pair[0]) ||
      !Array.isArray(pair[1]) ||
      !pair[1].length ||
      pair[1].length > listed.size ||
      new Set(pair[1]).size !== pair[1].length ||
      !pair[1].every((key: unknown) => known(key) && listed.has(key))
    )
      return false
    lines.add(pair[0])
  }
  return occurrences >= missing
}

export function checkQuoteFile(file: File) {
  if (!file.size || file.size > 4194304) throw new Error('请选择非空且不超过 4 MiB 的行情 CSV。')
  if (!/\.csv$/i.test(file.name)) throw new Error('请按模板选择扩展名为 .csv 的纯行情文件。')
}

export async function readQuoteFile(file: File) {
  checkQuoteFile(file)
  let bytes: Uint8Array
  try {
    bytes = new Uint8Array(await file.arrayBuffer())
  } catch {
    throw new Error('无法读取行情文件，请重新选择。')
  }
  if (bytes.byteLength !== file.size) throw new Error('文件大小已变化，请重新选择。')
  return bytes
}

export async function inspectLocalFile(file: File, alive: { current: boolean }) {
  if (!alive.current) return
  const bytes = await readQuoteFile(file)
  if (!alive.current) return
  const report = await window.guanchao.dailyQuoteEvidence(bytes)
  if (!alive.current) return
  if (!validReport(report)) throw new Error('本机行情核对结果格式异常，请重新核对。')
  return report
}
