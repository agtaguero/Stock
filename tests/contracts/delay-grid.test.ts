import { describe, it, expect } from 'vitest'
import reference from '../../docs/evidence/p2/order-notices.json'
import { emailTimes, phoneTimes } from '../../apps/desktop/renderer/pilot/backgroundOrder'
import { delayGrid, nextCell } from '../../apps/desktop/renderer/pilot/delayGrid'
describe('个人首页 B 队的同版提醒延迟', () => {
  it('复现预先登记的四档、失效及团队基准，保留每一个未选中的原因', () => {
    const { team, cells } = delayGrid(10, 40)
    expect(team).toMatchObject({ at: 1, price: 2040, start: 0 })
    const merged = cells.filter(v => v.method === 'both')
    expect(merged.map(r => [r.wait, r.start, r.at, r.price, r.delta, r.label])).toEqual([
      [1, 70, 75, 2045, 5, '候选报价'],
      [5, 310, 311, 2036, -4, '候选报价'],
      [15, 910, 911, 2048, 8, '候选报价'],
      [30, 1810, null, null, null, '计划已失效'],
    ])
    expect(merged[0].review.map(r => r.reason)).toEqual([
      'before',
      'late',
      'tie',
      'blocked',
      'over',
      'first',
      'later',
      'later',
      'closed',
      'closed',
    ])
    expect(cells.filter(r => r.method === 'email').map(r => [r.start, r.at])).toEqual([
      [100, 311],
      [340, 911],
      [940, null],
      [1840, null],
    ])
  })
  it('获证恰同秒不得选用，前后一秒分别算，未获证不借用另一渠道', () => {
    expect(([74, 75, 76] as const).map(p => delayGrid(p, 40).cells[0].at)).toEqual([75, 311, 311])
    const { cells } = delayGrid(100, 40)
    expect(cells[0].via).toEqual(['phone', 'email'])
    expect(cells[3].via).toEqual(['phone'])
    expect(delayGrid('none', 40).cells[1].start).toBeNull()
    expect(
      delayGrid('none', 'none').cells.every(
        r => r.start === null && r.at === null && r.delta === null && r.label === '送达未证实',
      ),
    ).toBe(true)
    expect(delayGrid(1499, 'none').cells[1].label).toBe('无合格报价')
    expect(delayGrid(1500, 'none').cells[1].label).toBe('计划已失效')
    expect(() => delayGrid(40, 10)).toThrow()
  })
  it('以预登记的四条可选价独立检查 768 个窗口和全部逐条记录', () => {
    const counts: Record<string, number> = {}
    let comparisons = 0
    for (const p of phoneTimes)
      for (const m of emailTimes) {
        const { cells } = delayGrid(p, m)
        expect(cells).toHaveLength(12)
        for (const r of cells) {
          const t = Math.min(
            r.method === 'email' || p === 'none' ? Infinity : Math.max(10 + r.wait * 60, p),
            r.method === 'phone' || m === 'none' ? Infinity : Math.max(40 + r.wait * 60, m),
          )
          const at = [1, 75, 311, 911].find(time => time > t)
          const selected = r.review.filter(v => v.reason === 'first')
          expect(selected.map(v => v.visible)).toEqual(at ? [at] : [])
          expect(r.start).toBe(isFinite(t) ? t : null)
          expect(r.at).toBe(at ?? null)
          expect(r.delta).toBe(at === 75 ? 5 : at === 311 ? -4 : at === 911 ? 8 : null)
          expect(r.gates.every(g => g.ready >= g.known && g.ready >= g.delivered + 60 * r.wait)).toBe(
            true,
          )
          counts[r.label] = (counts[r.label] ?? 0) + 1
          comparisons += 1
        }
      }
    expect({ comparisons, counts }).toEqual(reference.quotes)
  })
  it('方向键保持相同的渠道或等待时间，首尾不跨格，其他按键交给按钮', () => {
    for (let i = 0; i < 12; i++) {
      expect(nextCell(i, 'ArrowRight')).toBe(i % 3 < 2 ? i + 1 : i)
      expect(nextCell(i, 'ArrowLeft')).toBe(i % 3 > 0 ? i - 1 : i)
      expect(nextCell(i, 'ArrowDown')).toBe(i < 9 ? i + 3 : i)
      expect(nextCell(i, 'ArrowUp')).toBe(i >= 3 ? i - 3 : i)
      expect(nextCell(i, 'Home')).toBe(0)
      expect(nextCell(i, 'End')).toBe(11)
      expect(nextCell(i, 'Enter')).toBeNull()
    }
  })
})
