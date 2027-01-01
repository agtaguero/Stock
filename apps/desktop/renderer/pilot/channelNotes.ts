import {
  CohortIssue,
  decodePair,
  maxBytes,
  plansHeader,
  tapeHeader,
  type Entry,
  type Proof,
} from './cohortInput'

export const noteHeader =
  'series,id,revision,day,phone_seen_s,phone_recorded_s,email_seen_s,email_recorded_s'
export type Note = { seen: number; recorded: number }
export type Viewed = { plan: Entry; phone: Note | null; email: Note | null }

export function fields(file: Uint8Array) {
  if (!file.byteLength || file.byteLength > maxBytes)
    throw new CohortIssue('每份 CSV 须非空且不超过 256 KiB')
  let raw: string
  try {
    raw = new TextDecoder('utf-8', { fatal: true }).decode(file).replaceAll('\r\n', '\n')
  } catch {
    throw new CohortIssue('表格须为 UTF-8')
  }
  const header = raw.split('\n', 1)[0]
  return { file, header, raw }
}

export function reading(delivery: Proof, a: string, b: string, label: string) {
  if (a === '' && b === '') return null
  if (delivery.known !== null && delivery.delivered === null)
    throw new CohortIssue(label + '已标为失败，不能同时填写查看手记')
  const second = /^(0|[1-9][0-9]{0,4})$/
  if (!second.test(a) || !second.test(b))
    throw new CohortIssue(label + '请成对填查看和记录的整秒，或都留空')
  const seen = Number(a),
    recorded = Number(b)
  if (seen < (delivery.delivered ?? 0) || recorded < seen || recorded > 48600)
    throw new CohortIssue(label + '查看不得早于送达，记下不得早于查看，均限 0 至 48600 秒')
  return { seen, recorded }
}

export function decodeViews(raw: Uint8Array[], sessions: ReadonlySet<string>): Viewed[] {
  if (raw.length !== 3) throw new CohortIssue('请一次选择计划、逐笔和手记三份表格')
  const tables = raw.map(fields)
  const plan = tables.find(t => t.header === plansHeader)
  const tick = tables.find(t => t.header === tapeHeader)
  const view = tables.find(t => t.header === noteHeader)
  if (!plan || !tick || !view) throw new CohortIssue('请核对三份表格和列名，不能重复')
  const entries = decodePair(plan.file, tick.file, sessions)
  // The ordinary pair reader validates the common series on all source rows.
  const series = plan.raw.split('\n', 2)[1].slice(0, 4)
  if (/[^a-zA-Z0-9_,\n-]/.test(view.raw)) throw new CohortIssue('手记只接受模板内的匿名编号、日期和整数')
  const lines = view.raw.replace(/\n$/, '').split('\n', 122).slice(1)
  if (lines.length !== entries.length) throw new CohortIssue('手记和计划行数须相同，缺项留空')
  return entries.map((plan, i) => {
    const cells = lines[i].split(',', 9)
    const where = '手记第 ' + (i + 2) + ' 行 · '
    if (
      cells.length !== 8 ||
      cells[0] !== series ||
      cells[1] !== plan.id ||
      cells[2] !== String(plan.revision) ||
      cells[3] !== plan.day
    )
      throw new CohortIssue(where + '组号、编号、修订、日期或列数不符')
    const phone = reading(plan.phone, cells[4], cells[5], where + '手机')
    const email = reading(plan.email, cells[6], cells[7], where + '邮件')
    return { plan, phone, email }
  })
}

export async function loadViews(files: File[], sessions: ReadonlySet<string>) {
  if (
    files.length !== 3 ||
    !files.every(f => f.size > 0 && f.size <= maxBytes && /\.csv$/i.test(f.name))
  )
    throw new CohortIssue('请一次选择三份非空 CSV，每份不超过 256 KiB')
  const data = await Promise.all(files.map(async f => new Uint8Array(await f.arrayBuffer())))
  return decodeViews(data, sessions)
}
