import { afterEach, describe, expect, it, vi } from 'vitest'
import { messages } from '../../apps/desktop/main/protocol'
import {
  inspectFreshness,
  percent,
  seconds,
  spanLabel,
  validFreshness,
} from '../../apps/desktop/renderer/quotes/freshness'
import demo from '../../docs/evidence/p2/freshness.json'

afterEach(() => vi.unstubAllGlobals())

describe('盘中时效只认同一来源的全日匿名报告', () => {
  it('接受演示结果及同内容的个人副本，拒绝串用', () => {
    expect(validFreshness(demo, 'synthetic')).toBe(true)
    expect(validFreshness(demo, 'local')).toBe(false)
    expect(validFreshness({ ...demo, mode: 'local' }, 'local')).toBe(true)
    for (const bad of [null, {}, [], undefined, false, { ...demo, source: 'PRIVATE' }]) {
      expect(validFreshness(bad, 'synthetic')).toBe(false)
    }
  })
  it('校验行数、分母、窗口、阈值、时长和不可授权字段', () => {
    for (const patch of [
      { rows: 0 },
      { rows: 20001 },
      { placed: 7021 },
      { tied: 1 },
      { late: 7021 },
      { undated: -1 },
      { outside: 3 },
      { permission_granted: true },
      { observation_days: 1 },
      { reference_conflict: 1 },
      { receipt_us: {} },
      { profiles: [...demo.profiles].reverse() },
      { profiles: new Array(3) },
      { receipt_us: { ...demo.receipt_us, p50: -1 } },
      { receipt_us: { ...demo.receipt_us, p95: 400000 } },
      { receipt_us: { ...demo.receipt_us, count: 7021 } },
      { receipt_us: { ...demo.receipt_us, symbol: 'ABC' } },
    ])
      expect(validFreshness({ ...demo, ...patch }, 'synthetic')).toBe(false)
    for (const patch of [
      { step: 5 },
      { limit: 30 },
      { spans: [] },
      { spans: new Array(16) },
      { total: null },
      { total: {} },
    ]) {
      const out = structuredClone(demo)
      Object.assign(out.profiles[0], patch)
      expect(validFreshness(out, 'synthetic')).toBe(false)
    }
    for (const patch of [
      { due: 899 },
      { stale: 178 },
      { fresh: 719 },
      { longest: 179 },
      { age_us: undefined },
      { age_us: { ...demo.profiles[0].spans[0].age_us, p95: 1 } },
      { age_us: { ...demo.profiles[0].spans[0].age_us, maximum: 7200000001 } },
      { age_us: { ...demo.profiles[0].spans[0].age_us, count: 899, p50: 6000000, p95: 6000000 } },
    ]) {
      const out = structuredClone(demo)
      Object.assign(out.profiles[0].spans[0], patch)
      expect(validFreshness(out, 'synthetic')).toBe(false)
    }
  })
  it('逐项核对分段合计，只有空时段能用空年龄', () => {
    const out = structuredClone(demo)
    const first = out.profiles[0].spans[0]
    first.conflict++
    first.absent--
    expect(validFreshness(out, 'synthetic')).toBe(false)
    Object.assign(first, {
      absent: first.due,
      fresh: 0,
      conflict: 0,
      stale: 0,
      longest: first.due,
      age_us: null,
    })
    expect(validFreshness(out, 'synthetic')).toBe(false)
    const blank = structuredClone(demo)
    Object.assign(blank, {
      rows: 1,
      placed: 0,
      undated: 1,
      outside: 0,
      tied: 0,
      late: 0,
      receipt_us: null,
    })
    for (const p of blank.profiles) {
      for (const span of [p.total, ...p.spans])
        Object.assign(span, {
          fresh: 0,
          stale: 0,
          conflict: 0,
          incomplete: 0,
          halted: 0,
          absent: span.due,
          age_us: null,
          longest: Math.min(7200 / p.step, span.due),
        })
    }
    expect(validFreshness(blank, 'synthetic')).toBe(true)
  })
  it('午休和收盘竞价不进检查区间，微秒不四舍五入到阈值', () => {
    expect([0, 7, 8, 15].map(i => spanLabel(i))).toEqual([
      '09:30 – 09:45',
      '11:15 – 11:30',
      '13:00 – 13:15',
      '14:45 – 14:57',
    ])
    expect(seconds(5_000_001)).toBe('5.000001 秒')
    expect(seconds(0)).toBe('0 秒')
    expect(seconds(undefined)).toBe('—')
    if (!validFreshness(demo, 'synthetic')) throw new Error('样例失配')
    expect(percent(demo.profiles[0].total)).toBe('98.29%')
  })
  it('仅向主窗口本机通道传入有界文件字节', async () => {
    const file = new File(['rows'], 'PRIVATE.csv')
    const local = { ...demo, mode: 'local' }
    const audit = vi.fn().mockResolvedValue(local)
    const sample = vi.fn().mockResolvedValue(demo)
    vi.stubGlobal('window', {
      guanchao: { dailyQuoteFreshness: audit, dailyQuoteFreshnessSample: sample },
    })
    const active = { current: true }
    expect(await inspectFreshness(file, active)).toBe(local)
    expect(audit.mock.calls).toEqual([[new TextEncoder().encode('rows')]])
    expect(sample).not.toHaveBeenCalled()
    expect(await inspectFreshness(null, active)).toBe(demo)
    expect(sample.mock.calls).toEqual([[]])
    audit.mockResolvedValue(demo)
    await expect(inspectFreshness(file, active)).rejects.toThrow('时效报告')
    expect(sample).toHaveBeenCalledTimes(1)
    for (const value of [new Uint8Array(), new Uint8Array(4 * 1024 * 1024 + 1), file, {}, 'path.csv']) {
      expect(messages.dailyQuoteFreshness.safeParse(value).success).toBe(false)
    }
  })
  it('打开另一页后丢弃文件和晚回的结果，不用样例覆盖文件错误', async () => {
    const audit = vi.fn()
    const sample = vi.fn()
    vi.stubGlobal('window', {
      guanchao: { dailyQuoteFreshness: audit, dailyQuoteFreshnessSample: sample },
    })
    const file = new File(['rows'], 'PRIVATE.csv')
    const active = { current: true }
    const pending = inspectFreshness(file, active)
    active.current = false
    expect(await pending).toBeUndefined()
    expect(audit).not.toHaveBeenCalled()
    await expect(inspectFreshness(new File([], 'a.csv'), { current: true })).rejects.toThrow('非空')
    expect(sample).not.toHaveBeenCalled()
    active.current = true
    sample.mockImplementation(() => {
      active.current = false
      return demo
    })
    expect(await inspectFreshness(null, active)).toBeUndefined()
  })
})
