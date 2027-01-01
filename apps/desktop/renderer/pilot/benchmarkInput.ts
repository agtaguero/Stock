// Only the explicitly selected 20-row numeric self-report is accepted.
import { absent, type Cell, type Row } from './benchmark'

export const sizeLimit = 8192
export const header =
  'id,expected_fen,a_sec,a_fen,a_issue,a_tokens,a_fee_fen,b_sec,b_fen,b_issue,b_tokens,b_fee_fen'
const flags = ['', 'summary', 'budget', 'material']

export class TableIssue extends Error {}

function numeric(v: string, low: number, high: number, line: number, title: string) {
  if (!/^(?:0|-?[1-9][0-9]{0,9})$/.test(v) || Number(v) < low || Number(v) > high)
    throw new TableIssue('第 ' + line + ' 行的' + title + '应为 ' + low + ' 至 ' + high + ' 的整数。')
  return Number(v)
}

function account(cols: string[], line: number, name: string): Cell {
  const [delay, answer, issue, usage, fee] = cols
  const cause = flags[numeric(issue, 0, 3, line, name + '干预码')]
  const value = {
    ...absent(),
    cause,
    tokens: usage === '' ? null : numeric(usage, 0, 10000000, line, name + '用量'),
    fee: fee === '' ? null : numeric(fee, 0, 1000000000, line, name + '费用'),
  }
  if (!delay && !answer) return value
  if (!delay || !answer)
    throw new TableIssue('第 ' + line + ' 行的' + name + '用时与答案须同时提供或同时留空。')
  const seconds = numeric(delay, 0, 3600, line, name + '用时')
  return {
    ...value,
    seconds,
    last: seconds,
    answer: numeric(answer, -1000000000, 1000000000, line, name + '答案'),
    state: seconds < 60 ? 'timely' : 'late',
  }
}

export function readNumeric(data: Uint8Array): Row[] {
  if (!data.length || data.length > sizeLimit) throw new TableIssue('请选择 1 至 8192 字节的 CSV。')
  let text = ''
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    throw new TableIssue('请另存为 UTF-8 编码。')
  }
  const lines = text.replaceAll('\r\n', '\n').replace(/\n$/, '').split('\n')
  if (lines.shift() !== header) throw new TableIssue('请核对表头、逗号及列顺序。')
  if (lines.length !== 20) throw new TableIssue('需要 20 道题。缺交请保留题号和标准答案。')
  return lines.map((s, i) => {
    const cols = s.split(','),
      line = i + 2
    if (cols.length !== 12 || cols[0] !== String(i + 1))
      throw new TableIssue('第 ' + line + ' 行应有 12 列，题号应为 ' + (i + 1) + '。')
    const expected = numeric(cols[1], -1000000000, 1000000000, line, '标准答案')
    return {
      number: i + 1,
      expected,
      sides: [account(cols.slice(2, 7), line, '甲方'), account(cols.slice(7), line, '乙方')],
    }
  })
}
