// Only the local anonymous tables. An empty cell is never a reported zero.
import { decodeViews, fields, type Viewed } from './channelNotes'
import { CohortIssue, maxBytes, plansHeader, type Entry } from './cohortInput'
import type { Single } from './channelPaths'
import { joined, openNotebook, seconds } from './viewClock'

export const actionsHeader =
  'series,id,revision,day,side,route,action,decision_s,logged_s,ordered,filled,amount_fen,fee_fen'
export type Choice = {
  route: Single
  decision: number
  logged: number
  ordered: number | null
  filled: number | null
  amount: number | null
  fee: number | null
}
export type Personal = { series: string; viewed: Viewed; choice: Choice | null }

function integer(cell: string, min: number, max: number, where: string) {
  if (!/^(0|[1-9][0-9]{0,12})$/.test(cell) || Number(cell) < min || Number(cell) > max)
    throw new CohortIssue(where + '请核对整数与允许范围')
  return Number(cell)
}

function parse(plan: Entry, cells: string[], where: string): Choice | null {
  if (!cells.some(Boolean)) return null
  const [route, kind, t, s, qty, count, money, fees] = cells
  if (route !== 'phone' && route !== 'email') throw new CohortIssue(where + '请写明实际参考的手机或邮件')
  const decision = integer(t, 0, 48600, where)
  const logged = integer(s, decision, 48600, where)
  const choice: Choice = {
    route,
    decision,
    logged,
    ordered: null,
    filled: null,
    amount: null,
    fee: null,
  }
  if (kind === 'skip' && !cells.slice(4).some(Boolean)) return choice
  if (kind !== 'order') throw new CohortIssue(where + '不操作时数量、金额和费用均须留空')
  choice.ordered = integer(qty, 1, 1_000_000, where)
  if (!count && !money && !fees) return choice
  choice.filled = integer(count, 0, choice.ordered, where)
  choice.amount = integer(money, choice.filled * plan.low, choice.filled * plan.high, where)
  if (fees) choice.fee = integer(fees, 0, 999_999_999, where)
  return choice
}

export function decodeActions(files: Uint8Array[], sessions: ReadonlySet<string>): Personal[] {
  if (files.length !== 4) throw new CohortIssue('请一次选择计划、逐笔、查看手记和本人决定四份表')
  const inputs = files.map(fields)
  const plans = inputs.find(x => x.header === plansHeader)
  const own = inputs.filter(x => x.header === actionsHeader)
  if (!plans || own.length !== 1) throw new CohortIssue('请检查四份表的列名和顺序，不能重复')
  const data = decodeViews(
    inputs.filter(x => x.header !== actionsHeader).map(x => x.file),
    sessions,
  )
  const group = plans.raw.split('\n', 2)[1].slice(0, 4)
  const source = own[0].raw
  if (/[^a-zA-Z0-9_,\n-]/.test(source))
    throw new CohortIssue('本人决定只接受约定的编号、日期、枚举和整数')
  const rows = source.replace(/\n$/, '').split('\n', 122).slice(1)
  if (rows.length !== data.length) throw new CohortIssue('每份计划对应一行本人记录，不清楚时留空')
  return data.map((viewed, i) => {
    const cells = rows[i].split(',', 14)
    const { id, day, revision, side } = viewed.plan
    const where = '本人决定第 ' + (i + 2) + ' 行 · '
    if (
      cells.length !== 13 ||
      cells[0] !== group ||
      cells[1] !== id ||
      cells[2] !== String(revision) ||
      cells[3] !== day ||
      cells[4] !== side
    )
      throw new CohortIssue(where + '组号、计划、修订、日期、方向或列数不符')
    return { series: group, viewed, choice: parse(viewed.plan, cells.slice(5), where) }
  })
}

export async function loadActions(files: File[], sessions: ReadonlySet<string>) {
  if (
    files.length !== 4 ||
    !files.every(f => f.size > 0 && f.size <= maxBytes && /\.csv$/i.test(f.name))
  )
    throw new CohortIssue('请选择四份非空 CSV，每份不超过 256 KiB')
  return decodeActions(
    await Promise.all(files.map(async f => new Uint8Array(await f.arrayBuffer()))),
    sessions,
  )
}

export async function openPersonal(files: File[], sessions: ReadonlySet<string>): Promise<Personal[]> {
  if (files.length === 4) return loadActions(files, sessions)
  if (files.length !== 3) throw new CohortIssue('请先选计划、逐笔和查看手记。已有决定表时，四份一起选。')
  const book = await openNotebook(files, sessions)
  return joined(book).map(viewed => ({ series: book.series, viewed, choice: null }))
}

export function yuanToFen(value: string) {
  if (!value) return ''
  if (!/^(0|[1-9][0-9]{0,10})(\.[0-9]{1,2})?$/.test(value))
    throw new CohortIssue('金额按元填写，最多两位小数，不用分隔符')
  const [whole, fraction = ''] = value.split('.')
  return String(Number(whole) * 100 + Number(fraction.padEnd(2, '0')))
}

export function editChoice(
  plan: Entry,
  route: string,
  kind: string,
  decision: string,
  stamp: string,
  ordered = '',
  filled = '',
  amount = '',
  fee = '',
) {
  if (kind !== 'order' && kind !== 'skip') throw new CohortIssue('请先区分不操作与本人自记委托')
  return parse(
    plan,
    [
      route,
      kind,
      String(seconds(decision)),
      String(seconds(stamp)),
      ordered,
      filled,
      yuanToFen(amount),
      yuanToFen(fee),
    ],
    '',
  )
}

export function decisionCsv(entries: Personal[]) {
  const rows = entries.map(({ series, viewed: { plan: p }, choice: c }) => {
    const values = c
      ? [
          c.route,
          c.ordered === null ? 'skip' : 'order',
          c.decision,
          c.logged,
          c.ordered,
          c.filled,
          c.amount,
          c.fee,
        ]
      : Array(8).fill('')
    return [series, p.id, p.revision, p.day, p.side, ...values].join(',')
  })
  return [actionsHeader, ...rows, ''].join('\n')
}
