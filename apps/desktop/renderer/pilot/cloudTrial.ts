// A local numeric statement. This is never an entitlement or dispatch decision.
export const trialFields =
  'day,route,host,mode,grant,model,tier,licensed,listed,fields,background,week,reset,shortLeft,shortKeep,weekLeft,weekKeep,bJobs,bDone,dirJobs,dirDone,requests,tools,failed,timeouts,pending,peakSec,personal,extraFen'
export const trialLimit = 16 * 1024
export const channels = {
  plan: 'OpenAI 套餐',
  openai: 'OpenAI API',
  deepseek: 'DeepSeek 按量',
  qwen: '通义千问按量',
}
export const modes = { open: '本机开窗', closed: '同机关窗', unattended: '独立 Linux 无人值守' }
type Mode = keyof typeof modes
type Channel = keyof typeof channels
type Reading = number | null

export class TrialProblem extends Error {}
function requireValue(ok: unknown, message: string): asserts ok {
  if (!ok) throw new TrialProblem(message)
}
function numeric(v: string, upper = 99999999) {
  requireValue(
    /^(0|[1-9][0-9]{0,7})$/.test(v) && Number(v) <= upper,
    '请按模板填写非负整数，状态用 0 或 1。',
  )
  return Number(v)
}
function reading(v: string, upper = 99999999) {
  return v === '?' ? null : numeric(v, upper)
}
function dayNumber(day: string) {
  const n = Date.parse(day)
  requireValue(
    /^20\d\d-\d\d-\d\d$/.test(day) &&
      Number.isSafeInteger(n) &&
      new Date(n).toISOString().slice(0, 10) === day,
    '请填写 2000 至 2099 年内的有效日期。',
  )
  return n / 86400000
}
function parseDay(line: string) {
  const cells = line.split(',')
  requireValue(cells.length === trialFields.split(',').length, '列数与模板不符。')
  const [day, route, host, mode, grant, model, tier] = cells
  const ordinal = dayNumber(day)
  requireValue(
    Object.hasOwn(channels, route) &&
      Object.hasOwn(modes, mode) &&
      ((host === 'desk' && mode !== 'unattended') || (host === 'linux' && mode === 'unattended')),
    '请核对通道、主机和工作模式。',
  )
  requireValue(
    /^G\d{3}$/.test(grant) && /^V\d{3}$/.test(model) && /^T\d{2}$/.test(tier),
    '授权、模型和档位只填临时编号。',
  )
  const [licensed, listed, fields, background] = cells.slice(7, 11).map(s => reading(s, 1))
  const week = reading(cells[11], 9999),
    reset = reading(cells[12], 1)
  requireValue(week !== 0, '周窗口从 1 开始。未知请填问号。')
  const [shortLeft, shortKeep, weekLeft, weekKeep] = cells.slice(13, 17).map(s => reading(s))
  const [bJobs, bDone, dirJobs, dirDone, requests, tools, failed, timeouts, pending] = cells
    .slice(17, 26)
    .map(s => numeric(s, 999999))
  const peakSec = reading(cells[26]),
    personal = reading(cells[27], 1),
    extraFen = reading(cells[28])
  requireValue(
    bDone <= bJobs &&
      dirDone <= dirJobs &&
      bDone + dirDone + failed + timeouts + pending === bJobs + dirJobs,
    '两岗交付、失败、超时和待核之和必须与派发量一致。',
  )
  requireValue(
    requests >= bDone + dirDone && tools <= requests && (bJobs + dirJobs > 0 || requests === 0),
    '请核对请求和工具轮次。无任务日请求应为 0。',
  )
  const batch = cells.slice(1, 7).join(',')
  return {
    day,
    ordinal,
    route: route as Channel,
    mode: mode as Mode,
    grant,
    model,
    tier,
    batch,
    licensed,
    listed,
    fields,
    background,
    week,
    reset,
    shortLeft,
    shortKeep,
    weekLeft,
    weekKeep,
    bJobs,
    bDone,
    dirJobs,
    dirDone,
    requests,
    tools,
    failed,
    timeouts,
    pending,
    peakSec,
    personal,
    extraFen,
  }
}
export type TrialDay = ReturnType<typeof parseDay>

export function readTrial(bytes: Uint8Array) {
  requireValue(
    bytes.byteLength > 0 && bytes.byteLength <= trialLimit,
    '请选择一份非空、至多 16 KiB 的 CSV。',
  )
  let src: string
  try {
    src = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new TrialProblem('请以 UTF-8 保存。')
  }
  src = src.replaceAll('\r\n', '\n')
  requireValue(!/[^a-zA-Z0-9,?\n-]/.test(src), '请删去模板外的文字、引号、公式或空格。')
  const lines = src.replace(/\n$/, '').split('\n')
  requireValue(
    lines.shift() === trialFields && lines.length > 0 && lines.length <= 64,
    '请保留表头，最多 64 行，限一份 14 天以内的记录。',
  )
  const rows = [...new Set(lines)].map(parseDay).sort((a, b) => a.ordinal - b.ordinal)
  requireValue(
    rows.every(r => r.batch === rows[0].batch),
    '不能合并不同通道、设备、模式、授权、模型或档位。请分批查看。',
  )
  requireValue(
    new Set(rows.map(r => r.day)).size === rows.length,
    '同一天有不同记录，未采用其中任何一条。',
  )
  requireValue(rows[rows.length - 1].ordinal - rows[0].ordinal < 14, '首尾日期须落在 14 个自然日内。')
  return { rows, duplicates: lines.length - rows.length }
}

function margin(left: Reading, keep: Reading) {
  return left == null || keep == null ? null : left - keep
}
function reviewDay(day: TrialDay, prior?: TrialDay) {
  const stop: string[] = [],
    missing: string[] = []
  const short = margin(day.shortLeft, day.shortKeep)
  const weekly = margin(day.weekLeft, day.weekKeep)
  const gaps = prior ? day.ordinal - prior.ordinal - 1 : 0
  if (gaps) missing.push('缺 ' + gaps + ' 天')
  const rights: [string, Reading][] = [
    ['应用与套餐资格', day.licensed],
    ['岗位与模型目录', day.listed],
    ['资料范围', day.fields],
  ]
  if (day.mode !== 'open') rights.push(['后台许可', day.background])
  for (const [key, value] of rights) {
    if (value === 0) stop.push(key + '未通过')
    if (value === null) missing.push(key + '待核')
  }
  if (day.personal === 1) stop.push('已影响个人使用')
  if (day.personal === null) missing.push('个人影响待核')
  if (day.extraFen === null) missing.push('费用未知')
  else if (day.extraFen > 0) stop.push('已有新增费用')
  if (day.peakSec === null && day.bJobs + day.dirJobs > 0) missing.push('峰时等待未知')
  if (day.pending + day.failed + day.timeouts) missing.push('未全部交付')
  let changed = false
  if (day.route === 'plan') {
    if (short === null) missing.push('短期余量或预留未知')
    else if (short < 0) stop.push('短期不足')
    if (weekly === null) missing.push('周余量或预留未知')
    else if (weekly < 0) stop.push('每周不足')
    if (day.week === null) missing.push('周窗口未知')
    if (prior && !gaps && prior.week !== null && day.week !== null) {
      const step = day.week - prior.week
      changed = step === 1 && day.reset === 1
      if ((step !== 0 && !changed) || (step === 0 && day.reset === 1)) missing.push('周变化待核')
    }
  }
  return { day, short, weekly, gaps, changed, stop, missing }
}

export function reviewTrial(source: ReturnType<typeof readTrial>, through = source.rows.length) {
  const { rows } = source
  requireValue(Number.isInteger(through) && through >= 1 && through <= rows.length, '查看范围无效。')
  const part = rows.slice(0, through)
  const days = part.map((d, i) => reviewDay(d, part[i - 1]))
  const start = part[0],
    end = part[through - 1]
  const span = end.ordinal - start.ordinal + 1
  const sum = (get: (d: TrialDay) => number) => part.reduce((n, d) => n + get(d), 0)
  const resets = days.filter(d => d.changed).length
  const stop = Array.from(new Set(days.flatMap(d => d.stop)))
  const missing = Array.from(new Set(days.flatMap(d => d.missing)))
  const bJobs = sum(d => d.bJobs),
    bDone = sum(d => d.bDone),
    dirJobs = sum(d => d.dirJobs),
    dirDone = sum(d => d.dirDone)
  if (start.route !== 'plan') stop.unshift('按量通道未开放')
  if (span < 7) missing.push('未满 7 天')
  if (start.route === 'plan' && !resets) missing.push('缺周变化凭据')
  if (!bDone) missing.push('B 队尚无交付')
  if (!dirDone) missing.push('总监尚无交付')
  const knownWait = part.filter(d => d.peakSec != null && d.bJobs + d.dirJobs > 0).map(d => d.peakSec!)
  const totals = {
    span,
    logged: part.length,
    gaps: span - part.length,
    resets,
    bJobs,
    bDone,
    dirJobs,
    dirDone,
    requests: sum(d => d.requests),
    tools: sum(d => d.tools),
    failed: sum(d => d.failed),
    timeouts: sum(d => d.timeouts),
    pending: sum(d => d.pending),
    knownFen: sum(d => d.extraFen ?? 0),
    unknownFees: part.filter(d => d.extraFen === null).length,
    peak: knownWait.length ? Math.max(...knownWait) : null,
    stopDays: days.filter(d => d.stop.length > 0).length,
    waitDays: days.filter(d => d.missing.length > 0).length,
    result: stop.length ? 'stop' : missing.length ? 'incomplete' : 'review',
  } as const
  return { start, end, days, stop, missing, totals }
}
