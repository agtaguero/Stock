// Everything in this module is a bundled synthetic fixture. No desktop bridge.
import subscription from '../../../../docs/evidence/p2/subscription.json'
import recovery from '../../../../docs/evidence/p2/recovery.json'
import monthly from '../../../../docs/evidence/p2/usage.json'
import { providers } from './formatting'

export { monthly }
export const resets = recovery.syntheticFinalTurns
export type Provider = keyof typeof providers
export type View =
  'test' | 'stream' | 'recovery' | 'usage' | 'cost' | 'holds' | 'routing' | 'scope' | 'benchmark'
export type Mode = Exclude<View, 'test'>
type Definition = readonly [label: string, detail: string]
const packageCases = {
  complete: ['已收到完成事件', '终态文本与增量一致。独立复算后仍未超过基准。'],
  lostTerminal: ['正文完整但缺终态', '文字已经显示完整，仍缺少完成事件和用量。不能把未知用量填成零。'],
  lateLimit: ['正文后提示超限', '保留额度受限的原因，不自动购买点数或改用 API。'],
  lateUnknown: ['正文后额度不明', '无法从回复长度推算实际余额，暂停本次核验。'],
  stopped: ['终态前停止', '仅核对已返回的用量，停止后的结果不再采用。'],
  expired: ['权限到期', '即使回执完整，也不能继续使用过期权限。'],
  default: ['未启用', '只读本机合成记录，无请求资格。'],
  identityOnly: ['只有登录身份', '身份、套餐额度、允许外发和无人值守分开验证。'],
  unapprovedVm: ['独立后台未获准', '独立服务器不能沿用桌面的许可。'],
  noWeeklyAllowance: ['周额度不足', '短期额度充足仍需要保护本周预留。'],
  versionMissing: ['找不到原版本', '没有批准的版本，不替换封存的经理模型。'],
} as const satisfies Record<keyof typeof subscription, Definition>
const chatCases = {
  verified: ['已收到完整回执', '完整用量与终止标志均已核对。成本由本机复算，研究未通过。'],
  cut: ['没有结束标志', '只保留首轮已核对的用量。续问没有结束标志，不重发。'],
  missing_usage: ['缺少续问用量', '没有计量凭证，保留待核。不能按零费用完成。'],
  length: ['长度截断', '长度限制导致回答不完整，拒绝采用。'],
  forbidden: ['夹带工具请求', '末轮只允许核对固定文本，额外工具不会执行。'],
  duplicate: ['重复回执', '相同回执只验收一次，已登记用量不重复累加。'],
  late: ['中断后迟到', '迟到时只核对用量，研究结论保持原状。'],
  stopped: ['续问后停止', '核对已发生的两轮用量，不再采纳或执行研究结果。'],
  mismatch: ['净收益不一致', '用量有效。模型给出的结果与独立复算不符，拒绝结论。'],
  no_grant: ['没有使用许可', '未启用该通道，不能切到其他服务。'],
  quota: ['额度只够一轮', '第一轮只读工具已返回，剩余额度不足，停止续问。'],
  revoked: ['续问前撤权', '保留首轮记录，撤权后不再发下一次请求。'],
} as const satisfies Record<keyof typeof recovery.chatCases.deepseek, Definition>

const labels = {
  verified: '回执通过核对',
  paused: '已暂停',
  interrupted: '中断待核',
  quota_limited: '额度受限',
  quota_unknown: '额度待核',
  accounted_only: '仅核对用量',
  pending: '续问待核',
  mismatch: '拒绝结论',
}
function stateName(key: string) {
  if (!Object.hasOwn(labels, key)) throw Error('缺少合成回执说明')
  return labels[key as keyof typeof labels]
}
function names<T extends object>(record: T) {
  return Object.keys(record) as (keyof T)[]
}

export function scenariosFor(provider: Provider) {
  if (provider === 'openai')
    return names(packageCases).map(key => {
      const r = subscription[key]
      const [label, description] = packageCases[key]
      return {
        key,
        label,
        description,
        state: stateName(r.status),
        requests: r.attempts,
        verified: r.verified,
        tools: 0,
        tokens: r.accounted_tokens,
        pending: r.attempts && r.accounted_tokens === null ? 1 : 0,
        duplicates: 0,
      }
    })
  return names(chatCases).map(key => {
    const r = recovery.chatCases[provider][key]
    const [label, description] = chatCases[key]
    return {
      key,
      label,
      description,
      state: stateName(r.state),
      requests: r.requests,
      verified: r.verified,
      tools: r.toolCalls,
      tokens: r.usageTokens,
      pending: r.pending,
      duplicates: r.duplicateReceipts,
    }
  })
}
export const wireRules = {
  openai: '套餐文本演练逐段核对正文与完成事件，未启用工具。身份登录不等于获得调用许可。',
  deepseek: '演练要求末条选项同时带结束原因与用量，并核对缓存命中和未命中的合计。',
  qwen: '演练在正文结束后单独等候用量块。此时选项应为空数组，之后仍须收到结束标志。',
}
export const restarts = {
  reserved: ['预留后', '尚未发出，释放三份预留。旧编号不能再用。'],
  sent: ['发出后', '三笔请求的结果仍不明。两笔模拟按量请求占用现金预算，不随跨月释放。'],
  partial: ['正文中断', '先保留三笔待核，迟到的用量只用于核账，计回原月。'],
  settled: ['结算后', '已结算账单不会在新月份再次扣减。'],
} as const satisfies Record<keyof typeof resets, Definition>
export const categoryNames = {
  subscription: '套餐完成',
  metered: '按量完成',
  failed: '失败',
  cancelled: '超限取消',
  waiting: '等待',
} as const satisfies Record<keyof typeof monthly.after.counts, string>
export const costCases = [
  ...monthly.estimates.batches.map((v, i) => ({
    id: String(i),
    label: i === 0 ? '原岗位全按量' : '套餐覆盖前 ' + i + ' 批',
    value: v,
  })),
  { id: 'half', label: '前三批半覆盖', value: monthly.estimates.half },
  { id: 'metered', label: '前三批也按量付费', value: monthly.estimates.metered },
  { id: 'unquoted', label: '单价缺失', value: monthly.estimates.unquoted },
]
export function costDetails(id: string) {
  const pick = costCases.find(c => c.id === id)
  if (!pick) throw Error('未知预算情景')
  const { estimatedFen, selected } = pick.value
  const included = /^\d$/.test(id) ? Number(id) : 3
  const factor = id === 'metered' ? 0 : id === 'half' ? 0.5 : 1
  const budgetFen = 15000
  return {
    estimatedFen,
    selected,
    included,
    factor,
    budgetFen,
    remaining: estimatedFen === null ? null : budgetFen - estimatedFen,
    roles: monthly.estimates.roles.map(role => ({
      ...role,
      selected: role.batch !== null && role.batch <= included,
    })),
  }
}
