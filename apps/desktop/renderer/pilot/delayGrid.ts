import { methods, minutes, quote, tape, timing, type Mark, type Selection } from './backgroundOrder'
import { printTiming } from './printTiming'

export type Wait = (typeof minutes)[number]
type TapePoint = (typeof tape)[number]
export type Decision =
  | 'unconfirmed'
  | 'expired'
  | 'closed'
  | 'late'
  | 'before'
  | 'tie'
  | 'blocked'
  | 'over'
  | 'first'
  | 'later'

function decide(start: number | null, point: TapePoint, earlier: boolean): Decision {
  const [event, visible, price, tradable] = point
  if (start === null) return 'unconfirmed'
  if (start >= 1500) return 'expired'
  if (visible >= 1500) return 'closed'
  if (event < start) return visible > start ? 'late' : 'before'
  if (event === start) return 'tie'
  if (!tradable) return 'blocked'
  if (price > 2050) return 'over'
  return earlier ? 'later' : 'first'
}

export function delayGrid(phone: Mark, email: Mark) {
  const stamps = timing('custom', phone, email)
  const team = quote([], 'both', 0)
  // Walk the complete tape for each delay. Do not combine a delivery on
  // one device with evidence on another, or choose today's lowest ask.
  const cells = minutes.flatMap(wait =>
    methods.map(method => {
      const result = quote(stamps, method, wait)
      const { gates } = printTiming(
        stamps.filter(s => method === 'both' || method === s.channel),
        wait,
        1600,
      )
      let found: TapePoint | undefined
      const review = tape.map(p => {
        const reason = decide(result.start, p, found !== undefined)
        if (reason === 'first') found = p
        return { event: p[0], visible: p[1], price: p[2], reason }
      })
      if ((found?.[1] ?? null) !== result.at || (found?.[2] ?? null) !== result.price)
        throw Error('候选报价与时点复核不一致')
      const delta = result.price === null || team.price === null ? null : result.price - team.price
      return { wait, method, ...result, gates, delta, review }
    }),
  )
  return { team, cells, stamps }
}
export type DelayCell = ReturnType<typeof delayGrid>['cells'][number]
export function nextCell(index: number, key: string) {
  const x = index % methods.length
  const y = Math.floor(index / methods.length)
  switch (key) {
    case 'ArrowUp':
      return y > 0 ? index - methods.length : index
    case 'ArrowDown':
      return y < minutes.length - 1 ? index + methods.length : index
    case 'ArrowLeft':
      return x > 0 ? index - 1 : index
    case 'ArrowRight':
      return x < methods.length - 1 ? index + 1 : index
    case 'Home':
      return 0
    case 'End':
      return methods.length * minutes.length - 1
  }
  return null
}

export const channelNames: Record<Selection, string> = {
  both: '两路取早',
  phone: '只看手机',
  email: '只看邮件',
}
export const decisions: Record<Decision, string> = {
  unconfirmed: '送达未证实',
  expired: '起算时已失效',
  closed: '撤销时或之后才可见',
  late: '事件早于起算，迟到也排除',
  before: '早于起算',
  tie: '与起算同秒，排除',
  blocked: '不可交易',
  over: '超过限价',
  first: '首条合格',
  later: '已有更早的合格报价',
}
