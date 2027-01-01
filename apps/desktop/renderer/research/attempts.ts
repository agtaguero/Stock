// A projection of one consistent snapshot. Never infer a tariff from a zero amount.
import type { ResearchJob, ResearchStatus } from '@stock/contracts'

export type Charge = ResearchStatus['charges'][number]
type Stage = ResearchJob['stage']
type State = Charge['stage']
export const routes = {
  'openai-subscription': 'OpenAI 套餐',
  'deepseek-metered': 'DeepSeek 按量',
  'qwen-metered': '通义千问按量',
} as const
export type Route = keyof typeof routes
export type TaskSnapshot = Pick<ResearchJob, 'id' | 'stage' | 'attempts' | 'request'> & {
  sealed: boolean
}
export type Claim = TaskSnapshot & { route: 'fixture' | Route; order?: string[] }

const localLast: Record<Stage, (State | null)[]> = {
  queued: [null],
  waiting: ['released'],
  reserved: ['reserved'],
  sent: ['sent'],
  unknown: ['unknown'],
  blocked: [null, 'released'],
  done: ['settled'],
  recovered: ['settled'],
  rejected: ['settled'],
  cancelled: [null, 'released', 'unknown', 'settled'],
}
const cloudLast: Partial<Record<Stage, (State | null)[]>> = {
  done: ['settled'],
  rejected: ['settled', 'unknown'],
  waiting: [null, 'reserved', 'sent', 'released', 'unknown', 'settled'],
  cancelled: [null, 'released', 'unknown', 'settled'],
}

function exact(n: number) {
  if (!Number.isSafeInteger(n) || n < 0) throw Error('金额或笔数不能精确复核')
  return n
}

export function wholeYuan(fen: number) {
  const n = BigInt(exact(fen))
  return '¥' + String(n / 100n) + '.' + String(n % 100n).padStart(2, '0')
}

function unique(rows: Charge[]) {
  const map = new Map<string, Charge>()
  for (const r of rows) {
    if (
      !exact(r.plan) ||
      !r.request.trim() ||
      !r.job.trim() ||
      !/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(r.month) ||
      !['reserved', 'sent', 'unknown', 'released', 'settled'].includes(r.stage) ||
      (r.stage === 'settled') !== (r.actualFen !== null)
    )
      throw Error('请求、账期或金额与状态不符')
    exact(r.reservedFen)
    if (r.actualFen !== null) exact(r.actualFen)
    const old = map.get(r.request)
    if (old) {
      if (
        old.job !== r.job ||
        old.month !== r.month ||
        old.plan !== r.plan ||
        old.stage !== r.stage ||
        old.reservedFen !== r.reservedFen ||
        old.actualFen !== r.actualFen ||
        old.updated !== r.updated
      )
        throw Error('同一请求有不同记录')
    } else map.set(r.request, r)
  }
  return [...map.values()]
}

function match(t: Claim, rows: Charge[]) {
  const last = rows.find(r => r.request === t.request)
  const state = last?.stage ?? null
  if (
    !t.id.trim() ||
    exact(t.attempts) !== rows.length ||
    (t.request !== null && !last) ||
    t.sealed !== (t.stage === 'done')
  )
    throw Error('任务的尝试次数、结果或回执不符')
  if (t.route === 'fixture') {
    if (
      t.order !== undefined ||
      !localLast[t.stage]?.includes(state) ||
      rows.some(r => r !== last && r.stage !== 'released')
    )
      throw Error('演练任务与回执不符')
    return
  }
  const order = t.order
  if (
    !Object.hasOwn(routes, t.route) ||
    !order ||
    order.length !== rows.length ||
    new Set(order).size !== rows.length ||
    (order.at(-1) ?? null) !== t.request ||
    !cloudLast[t.stage]?.includes(state)
  )
    throw Error('申报通道、顺序或最后一次尝试有误')
  const byKey = new Map(rows.map(r => [r.request, r]))
  let prev = ''
  for (const key of order) {
    const row = byKey.get(key)
    if (!row || row.month < prev || (row !== last && !['released', 'settled'].includes(row.stage)))
      throw Error('尝试缺失、账期倒退或上一轮仍未核清')
    prev = row.month
    if (t.route === 'openai-subscription' ? row.reservedFen || row.actualFen : !row.reservedFen)
      throw Error('通道与预留或结算金额不符')
  }
}

function summary(rows: Charge[]) {
  let released = 0,
    releasedFen = 0,
    dispatched = 0,
    settledFen = 0,
    heldFen = 0,
    pending = 0,
    excessFen = 0
  for (const c of rows) {
    if (c.stage === 'released') {
      released++
      releasedFen = exact(releasedFen + c.reservedFen)
      continue
    }
    if (c.stage !== 'reserved') dispatched++
    if (c.actualFen === null) {
      pending++
      heldFen = exact(heldFen + c.reservedFen)
    } else {
      settledFen = exact(settledFen + c.actualFen)
      excessFen += Math.max(0, c.actualFen - c.reservedFen)
    }
  }
  exact(settledFen + heldFen)
  return {
    attempts: rows.length,
    dispatched,
    released,
    releasedFen,
    pending,
    heldFen,
    settledFen,
    finalFen: pending ? null : settledFen,
    excessFen,
  }
}

function take(group: Map<string, Charge[]>, key: string, row: Charge) {
  const rows = group.get(key)
  if (rows) rows.push(row)
  else group.set(key, [row])
}

export function statement(plan: number, tasks: Claim[], input: Charge[], includeOlder = false) {
  if (!exact(plan)) throw Error('缺少计划')
  const charges = unique(input)
  const own: Charge[] = [],
    older: Charge[] = []
  const byJob = new Map<string, Charge[]>(),
    byMonth = new Map<string, Charge[]>()
  for (const row of charges) {
    if (row.plan === plan) {
      own.push(row)
      take(byJob, row.job, row)
      take(byMonth, row.month, row)
    } else if (includeOlder && row.plan < plan && row.stage === 'unknown') older.push(row)
    else throw Error('混入其他计划')
  }
  const seen = new Set<string>()
  const jobs = tasks.map(t => {
    if (seen.has(t.id)) throw Error('任务编号重复')
    seen.add(t.id)
    const rows = byJob.get(t.id) ?? []
    match(t, rows)
    byJob.delete(t.id)
    return { job: t.id, route: t.route, stage: t.stage, ...summary(rows) }
  })
  if (byJob.size) throw Error('有未归属的费用')
  const months = [...byMonth.keys()].sort().map(month => ({ month, ...summary(byMonth.get(month)!) }))
  const report = {
    plan,
    jobs,
    months,
    olderPending: older.length,
    olderHeldFen: summary(older).heldFen,
    ...summary(own),
  }
  return { report, charges }
}

export type Statement = ReturnType<typeof statement>['report']

export function localStatement(data: ResearchStatus, archived: boolean) {
  const jobs = data.plan.jobs.map(j => ({
    id: j.id,
    stage: j.stage,
    attempts: j.attempts,
    request: j.request,
    sealed: j.report !== null,
    route: 'fixture' as const,
  }))
  return statement(data.plan.id, jobs, data.charges, !archived)
}
