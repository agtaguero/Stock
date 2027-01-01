// Shared validation for a personal unadjusted daily export. Synthetic identities are
// permitted only in the isolated historical exercise, never in live comparison.
import { aShareSymbol } from '@stock/contracts'
import { BarFileError as DailyProofError, invalid, cells, dateValid, scaled } from './barFile'

export const dailyProofHeader = 'date,code,open,high,low,close,preclose,volume,adjustflag,tradestatus'
export const dailyProofLimit = 256 * 1024
const required = dailyProofHeader.split(',')
const numeric = ['turn', 'pctChg', 'peTTM', 'pbMRQ', 'psTTM', 'pcfNcfTTM']
const allowed = new Set([...required, ...numeric, 'amount', 'isST'])

export type Observation = {
  open: number
  high: number
  low: number
  last: number
  line: number
  halted: boolean
  pre: number | null
  volume: string
}
type Scope = { mode: 'stock'; symbol: string; before: string } | { mode: 'year' }
export function dailyRows(bytes: Uint8Array, scope: Scope) {
  let symbol = scope.mode === 'stock' ? scope.symbol : ''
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
    const id = code
      ? aShareSymbol(code[2] + '.' + code[1])
      : scope.mode === 'year' && /^(Q0[123]|REF)$/.test(get('code'))
        ? get('code')
        : null
    if (!id || (symbol && id !== symbol))
      invalid(line, scope.mode === 'stock' ? '股票与查询代码或市场不同' : '需要一份只含同一标的的日线表')
    symbol = id
    const date = get('date')
    if (scope.mode === 'stock') {
      if (!dateValid(date) || date >= scope.before) invalid(line, '须为已核实且早于原价请求日的开市日')
    } else if (!dateValid(date) || date < '2025-01-01' || date >= '2027-01-01')
      invalid(line, '仅接受 2025 和 2026 年开市日')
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
    entries.set(date, { line, open, high, low, last, pre, halted, volume: volume.toString() })
  }
  return { symbol, entries }
}
