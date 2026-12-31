import { describe, expect, it } from 'vitest'
import { sessionHint } from '../../apps/desktop/renderer/quotes/calendar'

const hint = (last: string, day: string) => {
  const now = Date.parse(day + 'T08:30:00+08:00')
  return sessionHint(last, now, now)
}

describe('沪深日历只用来解释返回日，不认定交易状态或监测实时延迟', () => {
  it('北京时间过零点时，上一计划开市日的行情仍保留日期提示', () => {
    const checked = Date.parse('2026-12-31T15:59:59.999Z')
    expect(sessionHint('2026-12-31', checked, checked)).toMatchObject({
      isToday: true,
      notice: '',
      next: '2027-01-04',
    })
    expect(sessionHint('2026-12-31', checked, checked + 1)).toEqual({
      isToday: false,
      today: '2027-01-01 · 计划休市',
      notice: '非今日行情。今日计划休市。返回的是上一计划开市日的记录。下一计划开市日为 2027-01-04。',
      next: '2027-01-04',
    })
  })

  it.each([
    ['2026-12-31', '2027-01-03', '2027-01-04'],
    ['2027-02-04', '2027-02-10', '2027-02-15'],
    ['2026-02-13', '2026-02-14', '2026-02-24'],
    ['2025-09-30', '2025-10-01', '2025-10-09'],
  ])('核对 %s 之后的假期和调休周末 %s', (prior, closed, next) => {
    const result = hint(prior, closed)
    expect(result.notice).toContain('上一计划开市日的记录')
    expect(result.notice).toContain('今日计划休市')
    expect(result.next).toBe(next)
  })

  it('有更近的计划开市日时，不用休市解释更早的报价', () => {
    const older = hint('2026-12-30', '2027-01-01')
    expect(older.notice).toContain('早于上一计划开市日（2026-12-31），原因待核')
    expect(older.notice).not.toContain('停牌')
    const open = hint('2026-12-31', '2027-01-04')
    expect(open.notice).toContain('今日计划开市，尚未收到今日记录')
    expect(open.today).toContain('实时状态待核')
    expect(open.next).toBe('2027-01-05')
  })

  it('已核日历两端不向外推，超出范围的周末也不推算下次开市', () => {
    expect(hint('2024-12-31', '2025-01-01').notice).not.toContain('上一计划开市日')
    expect(hint('2027-12-31', '2027-12-31').next).toContain('超出')
    for (const day of ['2028-01-01', '2028-01-03']) {
      const unknown = hint('2027-12-31', day)
      expect(unknown.next).toContain('超出')
      expect(unknown.notice).not.toContain('计划')
    }
  })

  it('时钟回拨时不推测节假日或给出日期', () => {
    const checked = Date.parse('2027-01-01T08:00:00+08:00')
    const reversed = sessionHint('2026-12-31', checked, checked - 1)
    expect(reversed.notice).toContain('时钟待核')
    expect(reversed.notice).not.toContain('休市')
    expect(reversed.next).toBe('时钟待核')
  })
})
