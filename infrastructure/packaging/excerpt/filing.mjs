// These are *selected rows* from one income statement. An unknown line is an
// error, so subtotals, notes and unmatched years are never silently discarded.
export const fields = [
  '净利润',
  '归属于母公司股东的净利润',
  '少数股东损益',
  '基本每股收益',
  '稀释每股收益',
]
export const columns = [
  '证券代码',
  '报告期',
  '实际公告日',
  '报表口径',
  '利润单位',
  ...fields.slice(0, 3),
  '每股收益单位',
  ...fields.slice(3),
]
export const units = ['元', '万元', '百万元', '亿元']
const titles = new Map(fields.map((name, index) => [name, index]))
titles.set('归母净利润', 1)
titles.set('归属于母公司所有者的净利润', 1)
titles.set('归属于母公司所有者的净利润(净亏损)', 1)
titles.set('归属于母公司股东的净利润(净亏损)', 1)
const separators = /[\u00a0\u3000 ]+/u
const phrase = /\((?:净)?亏损以[“"「]?[−－-][”"」]?号填列\)$/u
const indexPattern = /^(?:[一二三四五六七八九十]+、|[1-9][.、]|\([一二三四五六七八九十1-9]+\))/u

function subject(text) {
  const clean = text
    .replace(/[\u00a0\u3000 ]/gu, '')
    .replaceAll('（', '(')
    .replaceAll('）', ')')
    .replaceAll('．', '.')
    .replace(indexPattern, '')
    .replace(phrase, '')
  const key = titles.get(clean.replace(/\(元\/股\)$/u, ''))
  if (key === undefined || (key < 3 && clean.endsWith('(元/股)')))
    throw Error('科目不在五项中，请对照示例核实名称。')
  return key
}

function numeric(text) {
  const value = text.replaceAll('，', ',').replace(/^[−－]/u, '-')
  if (['—', '--'].includes(value)) return ''
  const normalized = value.replaceAll(',', '')
  if (
    !/^-?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]{1,12})?$/u.test(value) ||
    !/^-?[0-9]{1,20}(?:\.[0-9]{1,12})?$/u.test(normalized)
  )
    throw Error('检查小数点、千分位和负号。缺项请明确写 —。')
  return normalized
}

export function parseRows(text) {
  if (typeof text !== 'string' || text.length > 4096)
    throw Error('只粘贴五个科目，合计最多 4,096 个字符。')
  const rows = []
  const used = new Set()
  for (const [i, original] of text.split(/\r\n?|\n/).entries()) {
    if (!original.trim()) continue
    try {
      if (original.includes('\t') && original.split('\t').some(cell => !cell.trim()))
        throw Error('不能省略空单元格。请在原位置写 —。')
      const row = original.trim()
      let title, parts
      if (row.includes('\t')) {
        ;[title, ...parts] = row.split('\t').map(x => x.trim())
      } else {
        const tokens = row.split(separators)
        // Never splice a malformed numeric token onto another amount.
        const start = tokens.findIndex((v, i) => i > 0 && /^[-−－—0-9+,.]/u.test(v))
        if (start < 1) throw Error('科目与数字之间请保留空格或制表符。')
        title = tokens.slice(0, start).join('')
        parts = tokens.slice(start)
      }
      const index = subject(title)
      if (used.has(index)) throw Error('同一科目出现多次。请每次只摘录一张表。')
      if (parts.length < 1 || parts.length > 3) throw Error('每行需要一至三列数字，请移除附注列。')
      if (rows.length && parts.length !== rows[0].values.length)
        throw Error('各行列数不同，请检查漏列，缺项用 — 占位。')
      const values = parts.map(numeric)
      rows.push({ index, line: i + 1, values })
      used.add(index)
    } catch (error) {
      throw Error('第 ' + (i + 1) + ' 行　' + error.message)
    }
  }
  if (!rows.length) throw Error('请先粘贴科目与数字。')
  return { rows, width: rows[0].values.length }
}

function day(raw) {
  if (raw.startsWith('0000-') || !/^[0-9]{4}-(?:0[1-9]|1[0-2])-(?:[0-2][0-9]|3[01])$/.test(raw))
    return false
  const date = new Date(raw + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === raw
}

function symbolAt(text, date) {
  const value = text.trim().toUpperCase()
  const valid = /^[0-9]{6}\.(?:SH|SZ|BJ)$/.test(value)
  const code = value.slice(0, 6)
  if (
    valid &&
    ((value.endsWith('.SH') && date >= '1990-12-19' && /^(?:600|601|603|605|688)/.test(code)) ||
      (value.endsWith('.SZ') &&
        ((code >= '000001' && code <= '000999') ||
          (code >= '001200' && code <= '004999') ||
          (code >= '300000' && code <= '309799'))) ||
      (value.endsWith('.BJ') &&
        ((code.startsWith('920') && date >= '2024-04-22') ||
          (/^(?:430|83|87)/.test(code) && date >= '2021-11-15' && date < '2025-10-09'))))
  )
    return value
  throw Error('检查六位证券代码、交易所后缀及公告日对应的号段。')
}

export function selectColumn(table, column) {
  if (!Number.isInteger(column) || column < 0 || column >= table.width)
    throw Error('请按原表的列标题指定取数列。')
  const result = fields.map(() => '')
  for (const row of table.rows) result[row.index] = row.values[column]
  if (!result.some(Boolean)) throw Error('这一列没有数值，请核对原表。')
  return result
}

export function residual(numbers) {
  if (!numbers.slice(0, 3).every(Boolean)) return null
  function exact(text) {
    const [integer, fraction = ''] = text.split('.')
    return BigInt(integer + fraction.padEnd(12, '0'))
  }
  const value = exact(numbers[0]) - exact(numbers[1]) - exact(numbers[2])
  const abs = (value < 0n ? -value : value).toString().padStart(13, '0')
  return (
    (value < 0n ? '-' : '') +
    abs.slice(0, -12) +
    ('.' + abs.slice(-12)).replace(/0+$/, '').replace(/\.$/, '')
  )
}

export function record(table, column, entry, today) {
  const [total, parent, minority, basic, diluted] = selectColumn(table, column)
  const { period, announced, scope, unit, eps } = entry
  if (!day(period) || !/(?:-03-31|-06-30|-09-30|-12-31)$/.test(period))
    throw Error('报告期须填自然季度的最后一天。')
  if (!day(announced) || announced < period || announced > today)
    throw Error('实际公告日应在报告期末至上海今日之间。')
  const code = symbolAt(entry.code, announced)
  if (!['合并累计', '母公司累计'].includes(scope)) throw Error('请核对报表口径，只接受累计值。')
  if (scope === '母公司累计' && (parent || minority))
    throw Error('母公司累计不能填归母净利润或少数股东损益。')
  const money = !!(total || parent || minority)
  if (money && !units.includes(unit)) throw Error('请按原表注明人民币利润单位。')
  if ((basic || diluted) && eps !== true) throw Error('须确认每股收益的单位为元/股。')
  return [
    code,
    period.replaceAll('-', ''),
    announced.replaceAll('-', ''),
    scope,
    money ? unit : '',
    total,
    parent,
    minority,
    basic || diluted ? '元/股' : '',
    basic,
    diluted,
  ]
}

export function csv(records) {
  if (!records.length || records.length > 2000) throw Error('每份文件限 1 至 2,000 行。')
  return '\uFEFF' + [columns, ...records].map(row => row.join(',')).join('\r\n') + '\r\n'
}
