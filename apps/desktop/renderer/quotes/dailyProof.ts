import { quoteSession, type OnlineBar, type OnlineQuote } from '@stock/contracts'
import { BarFileError as DailyProofError, normalized, historyRows } from './barFile'
import { adjacent } from './calendar'
import { dailyRows, type Observation } from './dailyRows'
export { BarFileError as DailyProofError, price4 } from './barFile'
export { dailyProofHeader, dailyProofLimit } from './dailyRows'

const day = 86400000
const labels = { open: '开', high: '高', low: '低', last: '收' } as const
const prices = Object.keys(labels) as (keyof typeof labels)[]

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
  const { entries } = dailyRows(bytes, { mode: 'stock', symbol: q.symbol, before })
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
