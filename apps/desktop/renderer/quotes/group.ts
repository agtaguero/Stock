import type { OnlineQuote, QuoteGroup } from '@stock/contracts'
import { lookup } from './symbols'

export function selection(text: string) {
  const codes: string[] = []
  if (text.length > 180) return { codes, error: '输入过长，请保留 2 至 5 个代码。' }
  const items = text.split(/[\s,，、;；]+/u).filter(Boolean)
  if (items.length > 5) return { codes, error: '一次最多查 5 只，请删去多余项。' }
  for (const item of items) {
    const code = lookup(item)
    if (!code) return { codes, error: '第 ' + (codes.length + 1) + ' 项无法识别，请检查沪深 A 股代码。' }
    if (codes.includes(code)) return { codes, error: code + ' 重复了，请保留一项。' }
    codes.push(code)
  }
  return { codes, error: '' }
}

export function checkSnapshot(
  data: QuoteGroup,
  codes: string[],
  previous: QuoteGroup | undefined,
  replies: OnlineQuote[],
): string {
  if (data.rows.length !== codes.length || !data.rows.some(r => r.quote)) return '行情条数不符，未更新。'
  if (previous && data.requestedAt < previous.checkedAt) return '本机时间早于上次校验，请检查时钟。'
  for (const [index, { symbol, quote }] of data.rows.entries()) {
    if (
      symbol !== codes[index] ||
      (quote &&
        (symbol !== quote.symbol ||
          quote.evidence.groupSize !== codes.length ||
          quote.receivedAt !== data.receivedAt ||
          quote.evidence.checkedAt !== data.checkedAt ||
          quote.evidence.identity !== 'market-and-code'))
    )
      return '回包与所选代码不符，未更新。'
    for (const old of [
      previous?.rows.find(row => row.symbol === symbol)?.quote,
      replies.find(q => q.symbol === symbol),
    ]) {
      if (!old) continue
      if (data.requestedAt < old.evidence.checkedAt) return '本机时间早于上次校验，请检查时钟。'
      if (
        quote &&
        (quote.bars[0].date < old.bars[0].date ||
          (quote.bars[0].date === old.bars[0].date &&
            !old.stale &&
            !old.degraded &&
            (quote.stale || quote.degraded)))
      )
        return symbol + ' 的行情日期倒退或同日质量下降，整组未更新。'
    }
  }
  return ''
}

export function move(quote: OnlineQuote) {
  const [bar, previous] = quote.bars
  if (!previous || quote.evidence.previousSession !== previous.date) return null
  return (Math.round(bar.last * 100) - Math.round(previous.last * 100)) / 100
}
