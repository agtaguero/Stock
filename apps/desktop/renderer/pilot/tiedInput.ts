import { type Mark, TableIssue } from './tiedSample'

export const header = 'item,revision,active,score,published,received,available'
export const bytesLimit = 128 * 1024

export function seconds(s: string) {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(s))
    throw new TableIssue('请使用同日 24 小时制时间 HH:MM:SS。')
  const [h, m, sec] = s.split(':').map(Number)
  return h * 3600 + m * 60 + sec
}

export function parseTable(raw: Uint8Array): Mark[] {
  if (!raw.byteLength || raw.byteLength > bytesLimit)
    throw new TableIssue('数字表应在 1 字节至 128 KiB 之间。')
  let text = ''
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(raw)
  } catch {
    throw new TableIssue('请使用 UTF-8 编码的数字表。')
  }
  const lines = text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n')
  if (lines.shift() !== header || !lines.length || lines.length > 2048)
    throw new TableIssue('请核对七列表头及行数，应有 1 至 2048 条记录。')
  return lines.map((line, i) => {
    const cols = line.split(',')
    const [item, revision, active, score, published, received, available] = cols
    if (
      cols.length !== 7 ||
      !(/^[1-9][0-9]{0,2}$/.test(item) && Number(item) <= 250) ||
      !/^[1-9][0-9]{0,3}$/.test(revision) ||
      !(active === '0'
        ? score === ''
        : active === '1' &&
          /^(?:0|-?[1-9][0-9]{0,6})$/.test(score) &&
          Math.abs(Number(score)) <= 1000000)
    )
      throw new TableIssue('第 ' + (i + 2) + ' 行的编号、版次、在池标记或分数有误。')
    try {
      const p = seconds(published),
        r = seconds(received),
        a = seconds(available)
      if (p > r || r > a) throw new TableIssue()
      return {
        id: Number(item),
        revision: Number(revision),
        score: active === '0' ? null : Number(score),
        published: p,
        received: r,
        available: a,
      }
    } catch {
      throw new TableIssue('第 ' + (i + 2) + ' 行请按 HH:MM:SS 填写公布、收到和可用时刻，并检查先后。')
    }
  })
}
