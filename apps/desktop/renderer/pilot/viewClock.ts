import { fields, noteHeader, reading, decodeViews, type Note, type Viewed } from './channelNotes'
import { CohortIssue, maxBytes, decodePair, plansHeader, type Entry } from './cohortInput'

export type Route = 'phone' | 'email'
export type Line = Pick<Entry, 'id' | 'day' | 'revision'> & {
  plan?: Entry
  phone: Note | null
  email: Note | null
}
export type Notebook = { series: string; lines: Line[] }
export const routes = ['phone', 'email'] as const
export const routeName = { phone: '手机', email: '邮件' }
const missing = { delivered: null, known: null }

export function seconds(text: string): number {
  if (!/^(?:[0-9]{6}|[0-9]{2}:[0-9]{2}:[0-9]{2})$/.test(text))
    throw new CohortIssue('请填六位数字，例如 093022 或 09:30:22')
  const raw = text.replaceAll(':', '')
  const h = Number(raw.slice(0, 2)),
    m = Number(raw.slice(2, 4)),
    s = Number(raw.slice(4))
  const delta = h * 3600 + m * 60 + s - 34200
  if (m >= 60 || s >= 60 || delta < 0 || delta > 48600)
    throw new CohortIssue('仅限当日 09:30:00 到 23:00:00，请核对时分秒')
  return delta
}

export function clockText(delta: number): string {
  if (!Number.isInteger(delta) || delta < 0 || delta > 48600) throw new CohortIssue('记录超出当天范围')
  const t = delta + 34200
  return [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60]
    .map(u => String(u).padStart(2, '0'))
    .join(':')
}

// Explicit action only. A device timestamp can never certify channel delivery.
export function localReading(day: string, now: number): string {
  const clock = new Date(now + 8 * 3600 * 1000).toISOString()
  if (clock.slice(0, 10) !== day) throw new CohortIssue('本机北京时间与本行日期不符，请按当日记录填写')
  const result = clock.slice(11, 19)
  seconds(result)
  return result
}

export function fromTimes(line: Line, route: Route, seen: string, recorded: string): Note | null {
  if (!seen && !recorded) return null
  if (!seen || !recorded) throw new CohortIssue('请填齐看到与记下，缺少一项时可同时留空')
  const proof = line.plan?.[route]
  const a = seconds(seen),
    b = seconds(recorded)
  if (proof?.known != null && proof.delivered === null) throw new CohortIssue('该路已标为失败')
  if (a < (proof?.delivered ?? 0)) throw new CohortIssue('看到不能早于这一路的送达')
  if (b < a) throw new CohortIssue('记下时间不能早于看到时间')
  return { seen: a, recorded: b }
}

function alone(data: ReturnType<typeof fields>, sessions: ReadonlySet<string>): Notebook {
  if (data.header !== noteHeader || /[^a-zA-Z0-9_,\n-]/.test(data.raw))
    throw new CohortIssue('单表填写请使用八列的匿名查看手记')
  const body = data.raw.replace(/\n$/, '').split('\n', 122).slice(1)
  if (!body.length || body.length > 120) throw new CohortIssue('手记限 1 到 120 行')
  const series = body[0].split(',', 1)[0]
  let last = '2025-01-02'
  const ids = new Set<string>()
  const lines = body.map((row, i) => {
    const cells = row.split(',', 9)
    const [group, id, revision, day, p1, p2, e1, e2] = cells
    const label = '手记第 ' + (i + 2) + ' 行 · '
    if (
      cells.length !== 8 ||
      group !== series ||
      !/^S[0-9]{3}$/.test(group) ||
      !/^P[0-9]{3}$/.test(id) ||
      ids.has(id) ||
      !/^[1-9][0-9]?$/.test(revision)
    )
      throw new CohortIssue(label + '请核对组号、计划号、修订和列数')
    if (!sessions.has(day) || day <= last)
      throw new CohortIssue(label + '每个开市日限一份，请按日期递增')
    ids.add(id)
    last = day
    return {
      id,
      day,
      revision: Number(revision),
      phone: reading(missing, p1, p2, label + '手机'),
      email: reading(missing, e1, e2, label + '邮件'),
    }
  })
  return { series, lines }
}

export function decodeNotebook(data: Uint8Array[], sessions: ReadonlySet<string>): Notebook {
  if (data.length === 1) return alone(fields(data[0]), sessions)
  if (data.length !== 2 && data.length !== 3)
    throw new CohortIssue('请选择手记，或计划和逐笔，可另附手记')
  const table = data.map(fields).find(t => t.header === plansHeader)
  if (!table) throw new CohortIssue('未找到计划表，请核对列名和顺序')
  const lines: Line[] =
    data.length === 2
      ? decodePair(data[0], data[1], sessions).map(plan => ({
          id: plan.id,
          day: plan.day,
          revision: plan.revision,
          plan,
          phone: null,
          email: null,
        }))
      : decodeViews(data, sessions).map(({ plan, phone, email }) => ({
          id: plan.id,
          day: plan.day,
          revision: plan.revision,
          plan,
          phone,
          email,
        }))
  return { series: table.raw.split('\n', 2)[1].slice(0, 4), lines }
}

export async function openNotebook(files: File[], sessions: ReadonlySet<string>) {
  if (
    files.length < 1 ||
    files.length > 3 ||
    !files.every(f => f.size > 0 && f.size <= maxBytes && /\.csv$/i.test(f.name))
  )
    throw new CohortIssue('请选择一到三份非空 CSV，每份不超过 256 KiB')
  return decodeNotebook(
    await Promise.all(files.map(async file => new Uint8Array(await file.arrayBuffer()))),
    sessions,
  )
}

export function serialize(book: Notebook, blank = false): string {
  const lines = book.lines.map(line => {
    const row: (string | number)[] = [book.series, line.id, line.revision, line.day]
    for (const route of routes) {
      const note = blank ? null : line[route]
      row.push(note?.seen ?? '', note?.recorded ?? '')
    }
    return row.join(',')
  })
  return [noteHeader, ...lines, ''].join('\n')
}

export function joined(book: Notebook): Viewed[] {
  return book.lines.map(({ plan, phone, email }) => {
    if (!plan) throw new CohortIssue('单张手记不能证明送达，请配对计划和逐笔')
    return { plan, phone, email }
  })
}
