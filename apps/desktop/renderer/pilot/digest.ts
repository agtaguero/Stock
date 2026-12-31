import fixture from '../../../../docs/evidence/p2/digests.json'
export type Period = keyof typeof fixture.periods
export type Format = 'phone' | 'brief' | 'detail'
export type Proof = 'absent' | 'revoked' | 'confirmed'
export const states = {
  current: ['连续订阅', '两个开关均在本期开始前开启。报告与原委托分开计数。'],
  late: ['中途订阅', '报告期内才开启此选项，不能补发本期内容。'],
  revoked: ['交接前退订', '原渠道已撤权。重新开启也不会恢复上一代预览。'],
  expired: ['预览已过期', '60 秒内未完成交接，原预览作废。报告期结束 24 小时后也不能重新准备。'],
  restored: ['从备份恢复', '副本不恢复报告或委托订阅，不重新交接已发出的测试报告。'],
} as const
export type Delivery = keyof typeof states
export const periods = fixture.periods
export const lateProofs = fixture.late

export function preview(period: Period, format: Format, condition: Delivery, proof: Proof) {
  const entry = fixture.periods[period]
  const result = entry[format]
  if (condition !== 'current') return { reason: states[condition][1] }
  if (format === 'detail' && proof !== 'confirmed')
    return {
      reason: proof === 'absent' ? '未核实查阅身份，不生成事件表。' : '交接前身份已失效，不显示正文。',
    }
  return { result, reason: states.current[1] }
}
