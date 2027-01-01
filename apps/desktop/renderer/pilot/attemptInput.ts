import { routes, statement, type Charge, type Claim, type Route } from '../research/attempts'

export const header = 'task,channel,outcome,attempts,ordinal,request,month,state,reservedFen,actualFen'
export const byteLimit = 128 * 1024
const outcomes = ['done', 'rejected', 'cancelled', 'waiting'] as const
const states = ['reserved', 'sent', 'released', 'unknown', 'settled'] as const

export class InputIssue extends Error {}
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new InputIssue(message)
}

function natural(text: string) {
  check(/^(0|[1-9][0-9]{0,11})$/.test(text), '请用最多 12 位的非负整数，金额以分为单位')
  return Number(text)
}

function pick<T extends string>(text: string, list: readonly T[]) {
  check((list as readonly string[]).includes(text), '请核对通道、任务结果与账务状态')
  return text as T
}

export function parseAttempts(bytes: Uint8Array) {
  check(bytes.byteLength > 0 && bytes.byteLength <= byteLimit, '限一份非空的 128 KiB 以内 CSV')
  let src: string
  try {
    src = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new InputIssue('请用 UTF-8 保存')
  }
  src = src.replaceAll('\r\n', '\n')
  check(!/[^a-zA-Z0-9,\n-]/.test(src), '只接受模板中的半角编号、字段和数值')
  const rows = src.replace(/\n$/, '').split('\n')
  check(
    rows.shift() === header && rows.length > 0 && rows.length <= 512,
    '请保留模板表头和 1 至 512 行记录',
  )
  const tasks = new Map<string, Claim & { order: string[] }>()
  const charges: Charge[] = []
  const unique = new Set(rows)
  for (const row of unique) {
    const cols = row.split(',')
    check(cols.length === 10, '每条记录应为十列')
    const [id, source, result, n, seq, key, month, state, cap, actual] = cols
    check(/^T[0-9]{3}$/.test(id), '任务用 T 和三位编号表示')
    const route = pick(source, Object.keys(routes) as Route[])
    const stage = pick(result, outcomes)
    const attempts = natural(n),
      index = natural(seq)
    check(attempts <= 512 && index <= attempts, '尝试次数与序号不符')
    let task = tasks.get(id)
    if (!task) {
      task = { id, route, stage, attempts, request: null, sealed: stage === 'done', order: [] }
      tasks.set(id, task)
    }
    check(
      task.route === route && task.stage === stage && task.attempts === attempts,
      '同一任务的通道、结果和总尝试次数须一致',
    )
    if (!attempts) {
      check(
        cols.slice(5).every(v => !v),
        '零次尝试不能附带账单',
      )
      continue
    }
    check(index > 0 && !task.order[index - 1], '每轮尝试须有唯一序号')
    check(/^R[0-9]{3}$/.test(key), '尝试用 R 和三位编号表示')
    task.order[index - 1] = key
    if (index === attempts) task.request = key
    charges.push({
      request: key,
      job: id,
      plan: 1,
      month,
      stage: pick(state, states),
      reservedFen: natural(cap),
      actualFen: actual === '' ? null : natural(actual),
      updated: '',
    })
  }
  const claims = [...tasks.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  try {
    const { report } = statement(1, claims, charges)
    return { report, repeated: rows.length - unique.size }
  } catch {
    throw new InputIssue('请核对每项任务的回执归属、序号、账期、通道和分项金额。上一轮未决时不能续问。')
  }
}

export async function readAttempts(file: File) {
  check(
    /\.csv$/i.test(file.name) && file.size > 0 && file.size <= byteLimit,
    '限一份非空的 128 KiB 以内 CSV',
  )
  const bytes = new Uint8Array(await file.slice(0, byteLimit + 1).arrayBuffer())
  check(bytes.byteLength === file.size, '文件有变化，请重新选择')
  return parseAttempts(bytes)
}
