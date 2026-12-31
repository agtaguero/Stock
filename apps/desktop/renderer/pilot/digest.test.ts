import { describe, it, expect } from 'vitest'
import { periods, preview, lateProofs, states, type Period, type Delivery } from './digest'

describe('手机简讯、邮件摘要和完整事件表', () => {
  for (const date of Object.keys(periods) as Period[]) {
    it(date + ' 保持消息数、交接数、内容权限和报告截止', () => {
      const group = periods[date]
      const mobile = preview(date, 'phone', 'current', 'absent').result!
      expect(mobile.body).toBe('报告已生成，请在本机核对。仅供复盘。')
      expect(mobile.corrections).toBe(0)
      const email = preview(date, 'brief', 'current', 'absent').result!
      expect(email.body).not.toMatch(/M[19]|股|元|@|http/)
      for (const proof of ['absent', 'revoked'] as const)
        expect(preview(date, 'detail', 'current', proof).result).toBeUndefined()
      const full = preview(date, 'detail', 'current', 'confirmed').result!
      expect(full.notices).toBe(email.notices)
      expect(full.attempts).toBe(email.attempts)
      expect(full.corrections).toBe((full.body.match(/更正/g) ?? []).length)
      for (const report of [mobile, email, full]) {
        expect(report.period).toBe(date)
        expect(
          report.confirmed + report.unknown + report.failed + report.accepted + report.untouched,
        ).toBe(report.notices)
        expect(report.body).not.toMatch(/账户|持仓|http|@|股|元/)
      }
      expect(group.cutoff).toMatch(/T00:00:00\+08:00$/)
      for (const key of Object.keys(states) as Delivery[]) {
        if (key !== 'current')
          for (const format of ['phone', 'brief', 'detail'] as const) {
            expect(preview(date, format, key, 'confirmed').result).toBeUndefined()
          }
      }
    })
  }
  it('以证明获知时刻为准，周报不会改写日报', () => {
    expect(periods.week.phone).toMatchObject({ notices: 4, confirmed: 1, unknown: 3 })
    expect(periods.week.brief).toMatchObject({ notices: 6, confirmed: 6, attempts: 7, corrections: 2 })
    expect(lateProofs.map(v => [v.shift, v.daily, v.weekly])).toEqual([
      [-1, 1, 1],
      [0, 0, 1],
      [1, 0, 1],
    ])
    expect(lateProofs.every(v => v.delivered === '2027-01-15T09:30:40+08:00')).toBe(true)
    expect(lateProofs[1].observed).toBe(periods.second.cutoff)
  })
})
