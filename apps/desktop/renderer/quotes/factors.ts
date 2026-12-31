import {
  aShareSymbol,
  quoteSession,
  shanghaiStamp,
  type OnlineQuote,
  type AdjustedHistory,
} from '@stock/contracts'
import { compareDays } from './basis'

export const factorLimit = 128 * 1024
export const factorHeader = 'code,dividOperateDate,foreAdjustFactor'
const columns = (factorHeader + ',backAdjustFactor,adjustFactor').split(',')
type Factor = { line: number; effective: string; multiplier: bigint; declared: string; covered: boolean }

export class FactorError extends Error {}
function invalid(line: number, reason: string): never {
  throw new FactorError('第 ' + line + ' 行' + reason + '，未采用该文件。')
}

function fields(line: string, index: number) {
  // The supported export contains only identifiers, ISO dates, decimal
  // numbers and literal headers. No free text or embedded CSV separators.
  if (line.length > 256) invalid(index, '过长')
  return line.split(',').map(value => {
    if (!value.includes('"')) return value
    if (!/^"[^"]+"$/.test(value)) invalid(index, '引号不完整')
    return value.slice(1, -1)
  })
}
function scaled(value: string, line: number) {
  const match = /^(0|[1-9]\d{0,8})(?:\.(\d{1,6}))?$/.exec(value)
  if (!match) invalid(line, '因子需要正数，最多六位小数')
  const result = BigInt(match[1] + (match[2] ?? '').padEnd(6, '0'))
  if (result === 0n) invalid(line, '因子不能为零')
  return result
}

function read(bytes: Uint8Array, symbol: string, cutoff: string) {
  if (!bytes.length || bytes.length > factorLimit)
    throw new FactorError('请选择 128 KiB 以内的非空因子 CSV。')
  let content: string
  try {
    content = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new FactorError('无法按 UTF-8 读取因子表。')
  }
  const lines = content.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n')
  if (lines.length < 2 || lines.length > 513) throw new FactorError('因子表需要表头和 1 至 512 条记录。')
  const header = fields(lines[0], 1)
  if (![3, 5].includes(header.length) || columns.slice(0, header.length).some(c => !header.includes(c)))
    invalid(1, '表头与因子模板不符')
  const seen = new Set<string>()
  return lines
    .slice(1)
    .map((raw, index): Factor => {
      const line = index + 2
      const cells = fields(raw, line)
      if (cells.length !== header.length) invalid(line, '列数与表头不符')
      const [code, effective, declared, back, adjust] = columns.map(name => cells[header.indexOf(name)])
      const identity = /^(sh|sz)\.(\d{6})$/i.exec(code)
      if (!identity || aShareSymbol(identity[2] + '.' + identity[1]) !== symbol)
        invalid(line, '须使用同一只股票的带市场代码')
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(effective) ||
        !Number.isFinite(Date.parse(effective)) ||
        new Date(effective).toISOString().slice(0, 10) !== effective ||
        effective < '1990-12-01' ||
        quoteSession(effective) === false ||
        effective >= cutoff
      )
        invalid(line, '日期无效、休市或未早于原价查询日')
      if (seen.has(effective)) invalid(line, '存在重复的因子日期')
      seen.add(effective)
      // Optional columns are checked but never substituted for the forward factor.
      if (header.length === 5) {
        scaled(back, line)
        scaled(adjust, line)
      }
      return {
        line,
        effective,
        declared,
        multiplier: scaled(declared, line),
        covered: quoteSession(effective) === true,
      }
    })
    .sort((a, b) => (a.effective < b.effective ? 1 : -1))
}

// fen × millionths of a unit has eight decimal places in yuan.
function yuan8(value: bigint) {
  return (
    (value / 100000000n).toString() +
    '.' +
    (value % 100000000n)
      .toString()
      .padStart(8, '0')
      .replace(/(\d{2}.*?)0+$/, '$1')
  )
}

export function evaluateFactors(quote: OnlineQuote, bytes: Uint8Array, history?: AdjustedHistory) {
  if (
    quote.evidence.source !== 'ashareapi/quote' ||
    quote.evidence.basis !== 'unadjusted-per-guide' ||
    quote.evidence.scope !== 'personal-display'
  )
    throw new FactorError('原价口径无法核对。')
  const cutoff = shanghaiStamp(quote.evidence.requestedAt).slice(0, 10)
  const factors = read(bytes, quote.symbol, cutoff)
  const checked = history ? compareDays(quote, history) : null
  if (history && (!checked || history.scope !== 'personal-display'))
    throw new FactorError('两次查询未匹配，无法对照前复权。')
  const forward = new Map(checked?.rows.map(r => [r.date, r.forward?.last]))
  const rows = quote.bars
    .filter(r => r.date < cutoff)
    .map(({ date, last }) => {
      const factor = factors.find(f => f.effective <= date)
      const service = forward.get(date)
      const fen = Math.round(last * 100)
      if (!Number.isSafeInteger(fen) || fen <= 0 || fen / 100 !== last)
        throw new FactorError('原价精度无法核对。')
      const product = factor ? factor.multiplier * BigInt(fen) : null
      const matches =
        product === null || service === undefined
          ? null
          : (product + 50n) / 100n === BigInt(Math.round(service * 1e6))
      return { date, last, factor, service, value: product === null ? null : yuan8(product), matches }
    })
  return {
    rows,
    total: factors.length,
    uncovered: factors.filter(f => !f.covered).length,
    lastUnit: factors[0].multiplier === 1000000n,
    applied: rows.filter(r => r.factor).length,
    paired: rows.filter(r => r.matches !== null).length,
    different: rows.filter(r => r.matches === false).length,
  }
}
