// A closed CSV format for one anonymous synthetic instrument. Never display file
// names, file contents, parser stack traces or an earlier ledger after a failure.
export const plansHeader =
  'series,id,revision,day,side,limit_fen,low_fen,high_fen,close_fen,stop_s,stop_reason,' +
  'phone_s,phone_known_s,email_s,email_known_s,observations'
export const tapeHeader = 'series,id,revision,day,seq,event_s,known_s,price_fen,volume,status,evidence'
export const maxBytes = 256 * 1024
export const statuses = ['trading', 'unknown', 'halted', 'locked_up', 'locked_down'] as const
export const evidence = ['print', 'snapshot', 'daily'] as const
export type Side = 'buy' | 'sell'
export type Proof = { delivered: number | null; known: number | null }
export type Tick = {
  event: number
  available: number
  price: number
  volume: number
  status: (typeof statuses)[number]
  kind: (typeof evidence)[number]
}
export type Entry = {
  id: string
  revision: number
  day: string
  side: Side
  limit: number
  low: number
  high: number
  close: number | null
  stop: number
  end: 'expiry' | 'cancel' | 'revision'
  phone: Proof
  email: Proof
  tape: Tick[]
}

export class CohortIssue extends Error {}

function check(value: unknown, reason: string, row?: number): asserts value {
  if (!value) throw new CohortIssue((row ? '第 ' + row + ' 行 · ' : '') + reason)
}
function integer(text: string, min: number, max: number) {
  const n = Number(text)
  check(/^(0|[1-9][0-9]{0,8})$/.test(text) && n >= min && n <= max, '请核对整数范围、前导零与时间顺序')
  return n
}
function choice<T extends string>(text: string, choices: readonly T[], reason: string): T {
  check((choices as readonly string[]).includes(text), reason)
  return text as T
}
function readProof(value: string, stamp: string): Proof {
  if (value === 'unknown' && stamp === '') return { delivered: null, known: null }
  const known = integer(stamp, 0, 48600)
  const delivered = value === 'failed' ? null : integer(value, 0, known)
  return { delivered, known }
}
function table(data: Uint8Array) {
  check(data.byteLength <= maxBytes, '每个文件限 256 KiB')
  let text = ''
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    throw new CohortIssue('请用 UTF-8 保存模板')
  }
  const normal = text.replaceAll('\r\n', '\n')
  check(!/[^a-zA-Z0-9_,\n-]/.test(normal), '请只使用规定的日期、整数与半角文字')
  const headerEnd = normal.indexOf('\n')
  const header = headerEnd < 0 ? normal : normal.slice(0, headerEnd)
  check(header === plansHeader || header === tapeHeader, '请选择配套 CSV，保留表头和列顺序')
  const limit = header === plansHeader ? 120 : 3000
  const lines = normal.replace(/\n$/, '').split('\n', limit + 2)
  check(lines.length <= limit + 1, '最多 120 份计划、3000 条逐笔观察')
  const width = header.split(',').length
  const rows = lines.slice(1).map((line, i) => {
    const cells = line.split(',', width + 1)
    check(cells.length === width, '列数不符或有空行', i + 2)
    return cells
  })
  return { header, rows }
}

export async function loadCohort(files: File[], sessions: ReadonlySet<string>) {
  check(files.length === 2, '请一次选择计划和逐笔两份 CSV')
  check(
    files.every(file => file.size > 0 && file.size <= maxBytes && /\.csv$/i.test(file.name)),
    '请选择两份非空的 CSV，单份限 256 KiB',
  )
  const pair = await Promise.all(files.map(async file => new Uint8Array(await file.arrayBuffer())))
  return decodePair(pair[0], pair[1], sessions)
}

export function decodePair(one: Uint8Array, two: Uint8Array, sessions: ReadonlySet<string>): Entry[] {
  const pair = [table(one), table(two)]
  const plans = pair.find(t => t.header === plansHeader)?.rows
  const tape = pair.find(t => t.header === tapeHeader)?.rows
  check(plans?.length && tape, '须包含计划表和逐笔表，至少一份计划')
  const series = plans[0][0]
  check(/^S[0-9]{3}$/.test(series), '匿名组号应为 S 和 3 位数字')
  const ids = new Set<string>()
  const entries: Entry[] = []
  let cursor = 0
  for (const [index, fields] of plans.entries()) {
    let line = '计划表第 ' + (index + 2) + ' 行'
    try {
      const [run, id, version, day, direction, price, min, max, mark, stop, reason, a, b, c, d, num] =
        fields
      check(series === run && /^P[0-9]{3}$/.test(id) && !ids.has(id), '请核对组号与唯一的计划号')
      check(
        sessions.has(day) && day > '2025-01-02' && (!index || day > entries[index - 1].day),
        '请按开市日递增，每日限一份。范围为 2025-01-03 至 2027-12-31',
      )
      const low = integer(min, 10, 1_000_000)
      const high = integer(max, low, 1_000_000)
      const item: Entry = {
        id,
        revision: integer(version, 1, 99),
        day,
        side: choice(direction, ['buy', 'sell'], '方向未登记'),
        limit: integer(price, low, high),
        low,
        high,
        close: mark ? integer(mark, low, high) : null,
        stop: integer(stop, 1, 7200),
        end: choice(reason, ['expiry', 'cancel', 'revision'], '截止原因未登记'),
        phone: readProof(a, b),
        email: readProof(c, d),
        tape: [],
      }
      const count = integer(num, 0, 25)
      for (let sequence = 1; sequence <= count; sequence++) {
        line = '逐笔表第 ' + (cursor + 2) + ' 行'
        const row = tape[cursor++]
        check(
          row &&
            row[0] === series &&
            row[1] === id &&
            row[2] === version &&
            row[3] === day &&
            row[4] === String(sequence),
          '组号、计划、修订、日期、序号或条数不符',
        )
        const event = integer(row[5], 0, 7200)
        const available = integer(row[6], event, 7200)
        check(available >= (item.tape.at(-1)?.available ?? 0), '请按当时可用顺序排列')
        item.tape.push({
          event,
          available,
          price: integer(row[7], 1, 1_000_000),
          volume: integer(row[8], 0, 100_000_000),
          status: choice(row[9], statuses, '交易状态未登记'),
          kind: choice(row[10], evidence, '证据类型未登记'),
        })
      }
      ids.add(id)
      entries.push(item)
    } catch (error) {
      if (error instanceof CohortIssue) throw new CohortIssue(line + ' · ' + error.message)
      throw error
    }
  }
  check(cursor === tape.length, '存在未归属的逐笔记录，请核对观察条数')
  return entries
}
