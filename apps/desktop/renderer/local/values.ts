import type { DailyPoint, ImportPreview } from '@stock/contracts'

export const sources = { csv: '规范 CSV', tushare: 'Tushare', baostock: 'BaoStock' }
export const formats: Record<string, string> = {
  csv: '规范 CSV',
  'tushare-csv': 'Tushare CSV',
  'tushare-json': 'Tushare JSON',
  'baostock-csv': 'BaoStock CSV',
}
export const stamp = (iso: string) => iso.slice(0, 19).replace('T', ' ')
export const whole = (num: number) => num.toLocaleString('zh-CN')

// Each transmitted integer is safe. A binary float division by 100 can still
// lose the last fen near 2^53, so only divide whole integers for presentation.
function two(value: bigint) {
  const amount = value < 0n ? -value : value
  return (
    (value < 0n ? '−' : '') +
    (amount / 100n).toLocaleString('zh-CN') +
    '.' +
    String(amount % 100n).padStart(2, '0')
  )
}
export function yuan(fen: number | null) {
  return fen === null ? '—' : two(BigInt(fen))
}
export function move(close: number, previous: number | null) {
  if (!previous) return '前收缺失'
  const delta = BigInt(close) - BigInt(previous)
  const rate = ((delta < 0n ? -delta : delta) * 10000n + BigInt(previous) / 2n) / BigInt(previous)
  return (delta < 0n ? '−' : delta > 0n ? '+' : '') + two(rate) + '%'
}
export function previewState(draft: ImportPreview) {
  if (draft.summary.adjustment === 'unspecified')
    return '文件未标明复权口径，只能预览。确认原始价格后，可在规范 CSV 中增加 adjustment 列并填写 raw。'
  if (draft.existing) return '本机版本 #' + draft.existing + ' 已收录完全相同的数据，本次不写入。'
  if (!draft.ticket) return '已与本机记录逐行比对，没有新增或更正。'
  return draft.summary.changed
    ? '请核对更正。保存会新增版本，旧记录仍可查看。'
    : '预览只在内存中保留十分钟，确认后才写入本机。'
}
export function changes(point: DailyPoint) {
  const old = point.previous
  if (!old) return []
  const fields = [
    ['name', '简称'],
    ['openFen', '开盘'],
    ['highFen', '最高'],
    ['lowFen', '最低'],
    ['closeFen', '收盘'],
    ['preCloseFen', '前收'],
    ['volumeShares', '成交股数'],
    ['amountFen', '成交额'],
  ] as const
  return fields.flatMap(([key, label]) => {
    if (old[key] === point[key]) return []
    const render = (val: string | number | null) =>
      typeof val === 'string'
        ? val
        : val === null
          ? '—'
          : key === 'volumeShares'
            ? whole(val)
            : yuan(val)
    return [label + ' ' + render(old[key]) + ' → ' + render(point[key])]
  })
}
export function problem(error: unknown) {
  return error instanceof Error && !(error instanceof DOMException)
    ? error.message.replace(/^Error: /, '')
    : '文件读取不完整，请重新选择'
}

// The service cursor is exclusive. UTC calendar arithmetic does not depend
// on the user's time zone, summer time or a presumed number of trading days.
export function afterDay(day: string) {
  const d = new Date(day + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}
