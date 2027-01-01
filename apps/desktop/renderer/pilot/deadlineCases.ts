import archive from '../../../../docs/evidence/p2/team-deadline.json'

export const controls = [158, 159, 160, 0] as const
export type Stamp = (typeof controls)[number]
export type Times = readonly [Stamp, Stamp, Stamp, Stamp]
export const initial: Times = [158, 158, 158, 159]
export const scenarios = {
  grid: '自选 4 份凭据',
  base: '全部提早一秒',
  renew: '主动维持原目标',
  none: '经理没有签署',
  foreign: '同名席位代签',
  missing: '没有旧目标',
  expired: '旧目标刚好过期',
  revoked: '旧目标已撤回',
  lateMeter: '反证计量迟到 20 秒',
  restart: '等计量时重启',
  emptyComparison: '同题比较缺两份',
  onlyComparison: '只有同题比较到齐',
  comparison: '同题比较停用',
  remove: '签前撤销反证权限',
  withdraw: '签后撤销反证权限',
  expiry: '核验时反证权限到期',
  stop: '签后全局停止',
  director: '总监正好踩线',
  dual: '双方都缺报',
  budget: '总监迟报且旧预算过期',
} satisfies Record<'grid' | keyof typeof archive.variants, string>
export type Scenario = keyof typeof scenarios
export const moments = archive.samples
export const timing = Object.freeze({
  team: archive.team,
  director: archive.director,
  use: archive.use,
  wait: archive.wait,
})
export const roles = ['B 队研究', '独立反证', '同题比较'] as const
export const vendors = ['OpenAI', 'DeepSeek', '通义千问'] as const
export const choices = ['研究答卷', '研究计量', '反证答卷', '反证计量'] as const
export const start = Date.parse(archive.base)
export function clock(n: number | null) {
  if (n === null || n === 0) return '未收到'
  return new Date(start + (n + 8 * 3600) * 1000).toISOString().slice(11, 19)
}
export function read(key: Scenario, times: Times, slot: 0 | 1 | 2) {
  const preset = key === 'grid' ? null : archive.variants[key]
  const row = preset ?? archive.matrix.find(r => r.times.every((t, i) => (t ?? 0) === times[i]))
  if (!row) throw new Error('缺少该时间组合')
  const received = [...row.times, ...(preset?.comparison ?? [120, 121])]
  const ledger = roles.map((name, i) => {
    const id = row.receipts[slot]![i]!
    const state = archive.states[id]!
    return {
      name,
      vendor: vendors[i]!,
      ready: row.ready[i] ?? null,
      stream: received[2 * i] ?? null,
      meter: received[2 * i + 1] ?? null,
      state,
    }
  })
  const result = archive.outcomes[row.outcome]!
  const when = preset ? preset.director : timing.director - 1
  return { ledger, result, when, at: moments[slot]! }
}
export type Snapshot = ReturnType<typeof read>
export function signature({ result: r }: Snapshot) {
  const signed = r.seal.at
  if (signed !== null) return clock(signed) + (r.seal.aim === 'renew' ? ' 签署维持' : ' 签署全现金')
  if (r.response === 'unsigned') return '未签署'
  if (r.response === 'other') return '拒绝代签'
  if (r.response === 'blocked') return '签署前已停用'
  if (r.signature === null) return '未凑齐两份有效研究'
  return '最早 ' + clock(r.signature)
}
export function cause({ result: r }: Snapshot) {
  switch (r.blocked) {
    case 'B/missing':
      return 'B 队缺报，且没有可沿用的旧版。'
    case 'B/revoked':
      return 'B 队缺报，旧目标已撤回。'
    case 'B/expired':
      return 'B 队缺报，旧目标在核验时到期。'
    case 'B/permission':
      return r.seal.at === null
        ? '独立反证已停用，不能沿用旧版。'
        : '签署后反证权限失效，不能使用此次签署或改用旧版。'
    case 'stopped':
      return '全局停止，未进入目标合成。'
    case 'director/expired':
      return '总监在截止时才交卷，旧预算也已到期。'
  }
  if (r.response === 'closed') {
    if (r.signature === timing.team) return '收齐后还需 1 秒复核。恰好到团队截止，不能补签。'
    return '收齐时已到团队截止。迟到的凭据只作复核和补账。'
  }
  if (r.response === 'waiting') return '答卷与计量须分别齐全。同题比较不能代替必要岗位。'
  if (r.response === 'other') return '代签人和本轮指定经理不是同一席位。'
  if (r.response === 'unsigned') return '研究及反证到齐，经理没有签署新目标。'
  if (r.chief.source === 'prior') return '总监签署时已到第二道截止，沿用原预算。'
  return r.seal.aim === 'renew'
    ? '目标比例与旧版相同，经理单独签署了新版。'
    : '研究完成后，经理按时单独签署了预设的全现金目标。'
}
export function decision({ result: r }: Snapshot) {
  if (r.blocked !== null || r.cashBp === null) return ['冻结常规再平衡', '不生成目标']
  const label =
    r.manager?.source === 'prior'
      ? 'B 队沿用旧版'
      : r.seal.aim === 'renew'
        ? 'B 队签署维持'
        : 'B 队主动全现金'
  return [label, '组合现金 ' + (r.cashBp / 100).toFixed(2) + '%']
}
export function chief({ result: r, when }: Snapshot) {
  if (r.chief.source === 'blocked') return r.blocked === 'stopped' ? '未使用' : '预算不可用'
  const stamp = when === null ? '未收到' : clock(when)
  return stamp + (r.chief.source === 'prior' ? ' 沿用旧预算' : ' 签署维持')
}
