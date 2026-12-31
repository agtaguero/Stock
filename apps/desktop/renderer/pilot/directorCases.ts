import archive from '../../../../docs/evidence/p2/director.json'

export type Example = keyof typeof archive.cases
export const cases = archive.cases
export const names = archive.names
export const stages = [archive.t0, archive.t1, archive.t2, archive.checkedAt].map(x => x.slice(11, 19))
export const day = archive.t0.slice(0, 10)
export const remaining = archive.capacityShares
export const examples = {
  both_missed: [
    '两方都缺报',
    'B 队额度不足，总监断线。两个旧版仍在有效期内，且逐项通过本轮检查。沿用旧版不计为主动维持。',
  ],
  renew: ['按时维持原案', '三队都提交了新目标。总监在截止前明确维持原配置，这是一次主动判断。'],
  team_timeout: ['仅 B 队超时', 'B 队本轮没有按时提交，使用仍有效的旧目标。总监明确维持三队预算。'],
  chief_timeout: [
    '仅总监超时',
    '三队都按时提交，总监没有新决定。预算沿用仍有效的旧版，不计作主动维持。',
  ],
  late_cash: [
    '空仓提议迟到',
    'B 队的空仓提议和总监的全现金提议均未赶上截止。迟到内容只待下轮复核，本轮使用先前有效版本。',
  ],
  explicit_cash: [
    'B 队主动空仓',
    'B 队按时提交了全部持有现金的完整目标。它仍占 30% 的预算，全部留在现金中。',
  ],
  zero_weight: [
    'B 队原有权重为零',
    '旧配置已将 B 队权重设为零，B 队暂停不会挡住其他团队。本次没有把它的预算转给其他队。',
  ],
  team_missing: ['B 队无旧目标', 'B 队超时，且没有可沿用的完整目标。缺席不能解释为清仓。'],
  team_expired: ['B 队目标已过期', 'B 队额度不足，旧目标在本次核对时已到期。不能把旧预算擅自转成现金。'],
  team_revoked: [
    'B 队目标已撤销',
    '本轮没有有效的新目标。旧目标已撤销，不能再从更早的档案里挑一份补用。',
  ],
  team_unqualified: [
    'B 队资格暂停',
    'B 队仍有正权重，资格已暂停。独立风控需另行处理已持有的风险，不能借机给其他团队增配。',
  ],
  chief_missing: ['总监无旧配置', '总监未按时提交，也没有可以沿用的旧配置。不能自动改为等权或全现金。'],
  chief_expired: ['总监配置已过期', '旧配置已到有效期终点。即使各队仍有目标，也没有有效预算可合并。'],
  chief_revoked: ['总监配置已撤销', '总监超时，上一版配置也已被撤销。各队不能代替总监决定预算。'],
  chief_substitute: [
    '同名总监尝试代签',
    '头衔相同，持有的却是另一个席位。本任期没有获准的旧版，不能临时换模型补签。',
  ],
  price_stale: ['估值已过时', '估值过旧，先核对价格及其可用时间。不能用当前价格补写先前的计算。'],
  missing_industry: [
    '行业信息缺失',
    '股票丁有正目标，但行业归属缺失。无法验证行业上限，本次不输出配置。',
  ],
  risk_block: ['独立风控未通过', '独立风控没有放行。经理和总监都不能绕过限制。'],
  revoked_account: ['模拟账户授权已撤销', '研究权限不能替代模拟账户权限。恢复授权后仍需重新对账。'],
  stopped: ['已全局停止', '停止期间只核对已发生的事实。迟到的模型输出不能启动新动作。'],
} as const satisfies Record<Example, readonly [string, string]>

const reason: Record<string, string> = {
  zero_weight: '零权重，跳过',
  target: '完整目标',
  cash: '主动全现金',
  carried: '沿用旧版',
  hold: '主动维持',
  missing: '缺少旧版',
  revoked: '已撤销',
  expired: '已过期',
  qualification: '资格暂停',
  term: '席位不符',
  stale: '估值过旧',
  risk: '风控拦截',
  account: '账户已撤权',
  stopped: '已停止',
}
const absence: Record<string, string> = {
  timeout: '超时',
  disconnected: '断线',
  late: '迟到',
  quota: '额度不足',
}
type Finding = { reason: string; missed: string | null; version: number | null; source: string }
export function describe(note: Finding | undefined) {
  if (!note) return '未进入核对'
  const when = note.missed ? (absence[note.missed] ?? '待核') : null
  const version = note.version == null ? '' : ' v' + note.version
  return [when, (reason[note.reason] ?? '待核') + version].filter(Boolean).join(' · ')
}

export function selection(key: Example) {
  const item = cases[key]
  const { limitedBp: after, beforeBp: before, approvedBp: budget, targetsBp: targets } = item
  const choice = examples[key]
  const lines = [
    { name: 'A 队', value: item.teams?.A },
    { name: 'B 队', value: item.teams?.B },
    { name: 'C 队', value: item.teams?.C },
    { name: '总监', value: item.chief },
  ].map(n => ({
    name: n.name,
    text: describe(n.value),
    source: n.value?.source ?? 'skipped',
  }))
  const result =
    item.blocked || !after || !before || !budget || !targets ? null : { after, before, budget, targets }
  return {
    title: choice[0],
    detail: choice[1],
    result,
    lines,
    verdict: !result ? '冻结常规再平衡' : item.activeHold ? '总监主动维持配置' : '沿用原配置',
  }
}
