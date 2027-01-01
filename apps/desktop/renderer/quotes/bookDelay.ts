import { BookError, bookTime, second, type BookItem, type BookDay } from './bookInput'

export type ProofText = { phone: string; email: string; asOf: string }
export const lateProof: ProofText = { phone: '09:32:00', email: '09:30:41', asOf: '' }
export type PlanText = {
  side: 'buy' | 'sell'
  start: string
  stop: string
  limit: string
  phone: string
  email: string
  seen: string
  proof?: ProofText
}

export const samplePlan: PlanText = {
  side: 'buy',
  start: '09:30:00',
  stop: '09:55:00',
  limit: '20.50',
  phone: '09:30:10',
  email: '09:30:40',
  seen: '',
}

export type ReceiptChoice = 'first' | 'phone' | 'email' | 'none'

export const reasons = {
  stop: '到期后才可用',
  ambiguous: '同时可用，次序不明',
  repeat: '同刻重报',
  conflict: '同刻改报',
  older: '旧盘口晚到',
  start: '未晚于起算秒',
  session: '不在同一连续竞价时段',
  status: '停牌或状态不明',
  missing: '缺买一或卖一',
  crossed: '买一不低于卖一',
  stale: '无法确认时差在 3 秒内',
  limit: '超出限价',
}
export type Exclusion = keyof typeof reasons
export type Finding = {
  label: string
  from: number | null
  state:
    '候选报价' | '送达未证实' | '计划已失效' | '无合格报价' | '等待中' | '尚无合格报价' | '等完将失效'
  via?: string
  item: BookItem | null
  price: number | null
  excluded: Partial<Record<Exclusion, { count: number; line: number }>>
}

function session(us: number) {
  if (us >= 34200 * second && us < 41400 * second) return 1
  if (us >= 46800 * second && us < 53820 * second) return 2
  return 0
}

function parseTime(value: string, label: string) {
  if (typeof value !== 'string') throw new BookError(label + '时刻格式不符。')
  const result = bookTime(value)
  if (value.length !== 8 || result === null)
    throw new BookError(label + '请填北京时间，格式为 HH:MM:SS。')
  return result
}

function parsePlan(plan: PlanText) {
  const start = parseTime(plan.start, '生效时刻')
  const stop = parseTime(plan.stop, '失效时刻')
  if (!session(start))
    throw new BookError('生效须在连续竞价时段，上午 09:30 至 11:30 或下午 13:00 至 14:57，不含终点。')
  if (stop <= start || stop > 54000 * second)
    throw new BookError('失效时刻须晚于生效，且不晚于当日 15:00:00。')
  if (!/^(?:0|[1-9]\d{0,6})(?:\.\d{1,2})?$/.test(plan.limit))
    throw new BookError('限价请填正数，单位元，最多两位小数。')
  const [yuan, fraction = ''] = plan.limit.split('.')
  const limit = Number(yuan) * 100 + Number(fraction.padEnd(2, '0'))
  if (!limit) throw new BookError('限价必须大于零。')
  function receipt(input: string, label: string) {
    if (input === '') return null
    const time = parseTime(input, label)
    if (time < start) throw new BookError(label + '不能早于生效。没有确认时请留空。')
    return time
  }
  if (
    plan.proof !== undefined &&
    (!plan.proof || typeof plan.proof !== 'object' || Array.isArray(plan.proof))
  )
    throw new BookError('获证记录格式不符。')
  const phone = receipt(plan.phone, '手机送达')
  const email = receipt(plan.email, '邮件送达')
  const seen = receipt(plan.seen, '本人查看')
  const cut = plan.proof ? receipt(plan.proof.asOf, '观察时点') : null
  const asOf = cut ?? 86400 * second - 1
  const observed = (at: number | null) => (at !== null && at <= asOf ? at : null)
  function qualify(delivered: number | null, value: string, label: string) {
    const known = receipt(value, label + '获证')
    if (known !== null && delivered === null) throw new BookError('请先填写' + label + '送达时刻。')
    if (known !== null && delivered !== null && known < delivered)
      throw new BookError(label + '获证不能早于送达。')
    const witnessed = observed(known)
    return {
      known: witnessed,
      delivered: witnessed === null ? null : delivered,
      late: witnessed !== null && witnessed >= stop,
    }
  }
  const proof = plan.proof
    ? {
        phone: qualify(phone, plan.proof.phone, '手机'),
        email: qualify(email, plan.proof.email, '邮件'),
        cut,
      }
    : null
  return {
    start,
    stop,
    limit,
    side: plan.side,
    phone: proof ? (proof.phone.late ? null : proof.phone.delivered) : phone,
    email: proof ? (proof.email.late ? null : proof.email.delivered) : email,
    seen: observed(seen),
    proof,
    asOf,
  }
}

type Schedule = ReturnType<typeof parsePlan>

export function proofLabel(event: NonNullable<Schedule['proof']>['phone']) {
  if (event.known === null) return '未获证'
  return (
    clockLabel(event.delivered) +
    ' 送达 · ' +
    clockLabel(event.known) +
    (event.late ? ' 获证，已失效' : ' 获证')
  )
}

// Take the max within one route before comparing the routes. A phone arrival
// can never be combined with an earlier confirmation from the email service.
function available(plan: Schedule, channel: 'phone' | 'email', wait: number) {
  const at = plan[channel]
  if (at === null) return null
  const elapsed = at + wait
  return plan.proof ? Math.max(elapsed, plan.proof[channel].known!) : elapsed
}

function confirmed(plan: Schedule, choice: ReceiptChoice, wait = 0) {
  const phone = choice === 'first' || choice === 'phone' ? available(plan, 'phone', wait) : null
  const email = choice === 'first' || choice === 'email' ? available(plan, 'email', wait) : null
  if (phone === null && email === null) return { at: null, route: '无已确认送达' }
  if (email === null || (phone !== null && phone < email)) return { at: phone, route: '手机' }
  if (phone === email) return { at: email, route: plan.proof ? '双路同刻' : '手机与邮件同秒' }
  return { at: email, route: '邮件' }
}

// Process equal-availability records as a group. Identical retransmissions
// can collapse, but line order never selects a price from a conflicting tie.
// Later arrivals cannot revise an observation already made.
function sameSnapshot(left: BookItem | null, right: BookItem) {
  return (
    left !== null && left.bid === right.bid && left.ask === right.ask && left.status === right.status
  )
}

function sequence(items: BookItem[], stop: number) {
  const flags = new Array<Exclusion | null>(items.length).fill(null)
  let latest = -1
  const seen = new Map<number, BookItem | null>()
  const fresh = new Map<number, BookItem | null>()
  for (let first = 0; first < items.length;) {
    if (items[first].visible >= stop) {
      flags.fill('stop', first)
      break
    }
    let end = first + 1
    while (end < items.length && items[end].visible === items[first].visible) end++
    fresh.clear()
    for (let i = first; i < end; i++) {
      const row = items[i]
      const prior = seen.get(row.event)
      if (prior !== undefined) flags[i] = sameSnapshot(prior, row) ? 'repeat' : 'conflict'
      else if (row.event <= latest) flags[i] = 'older'
      else {
        const other = fresh.get(row.event)
        if (other === undefined) fresh.set(row.event, row)
        else if (!sameSnapshot(other, row)) fresh.set(row.event, null)
      }
    }
    for (let i = first; i < end; i++) {
      if (flags[i] !== null) continue
      const row = items[i]
      const original = fresh.get(row.event)
      if (!original || fresh.size > 1) flags[i] = 'ambiguous'
      else if (original !== row) flags[i] = 'repeat'
    }
    for (const [event, value] of fresh) {
      seen.set(event, value)
      latest = Math.max(latest, event)
    }
    first = end
  }
  return flags
}

function eligible(row: BookItem, plan: Schedule, from: number, uncertainty: number): Exclusion | null {
  if (row.event < from + second) return 'start'
  const phase = session(row.event)
  if (!phase || phase !== session(row.visible)) return 'session'
  if (row.status !== 'trading') return 'status'
  if (row.bid === null || row.ask === null) return 'missing'
  if (row.bid >= row.ask) return 'crossed'
  if (row.visible - row.event + uncertainty > 3 * second) return 'stale'
  if (plan.side === 'buy' ? row.ask > plan.limit : row.bid < plan.limit) return 'limit'
  return null
}

export function replayBook(book: BookDay, input: PlanText, choice: ReceiptChoice) {
  const plan = parsePlan(input)
  const receipt = confirmed(plan, choice)
  const items = plan.proof?.cut != null ? book.items.filter(r => r.visible <= plan.asOf) : book.items
  const flags = sequence(items, plan.stop)
  const uncertainty = 10 ** (6 - book.precision) - 1
  const observe = (label: string, from: number | null): Finding => {
    const excluded: Finding['excluded'] = {}
    const empty = { label, from, item: null, price: null, excluded }
    if (from === null) return { ...empty, state: '送达未证实' }
    if (from >= plan.stop)
      return { ...empty, state: plan.asOf < plan.stop ? '等完将失效' : '计划已失效' }
    if (from > plan.asOf) return { ...empty, state: '等待中' }
    for (let i = 0; i < items.length; i++) {
      const row = items[i]
      const reason = flags[i] ?? eligible(row, plan, from, uncertainty)
      if (reason) {
        const record = (excluded[reason] ??= { count: 0, line: row.line })
        record.count++
      } else
        return {
          label,
          from,
          state: '候选报价',
          item: row,
          price: plan.side === 'buy' ? row.ask : row.bid,
          excluded,
        }
    }
    return { ...empty, state: plan.asOf < plan.stop ? '尚无合格报价' : '无合格报价' }
  }
  const rows = [observe('原始计划', plan.start)]
  for (const minutes of [1, 5, 15, 30]) {
    const { at, route } = confirmed(plan, choice, minutes * 60 * second)
    const result = observe('+' + minutes + ' 分钟', at)
    if (plan.proof && at !== null) result.via = route
    rows.push(result)
  }
  if (plan.seen !== null) rows.push(observe('本人查看', plan.seen))
  return { plan, receipt, rows }
}

export function clockLabel(us: number | null, precision: 0 | 3 | 6 = 0) {
  if (us === null) return '—'
  const s = Math.floor(us / second)
  const parts = [Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60, s % 60]
  const fraction = String(us % second)
    .padStart(6, '0')
    .slice(0, precision)
  return (
    (s >= 86400 ? '次日 ' : '') +
    parts.map(x => String(x).padStart(2, '0')).join(':') +
    (precision ? '.' + fraction : '')
  )
}
