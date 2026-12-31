import { afterEach, describe, expect, it, vi } from 'vitest'
import type { QuotePairReport } from '@stock/contracts'
import { messages } from '../../apps/desktop/main/protocol'
import { inspectPair, pairCutoff, validPair } from '../../apps/desktop/renderer/quotes/pairReport'

const cutoff = '2026-02-26T09:30:01.350001+08:00'
const pair: QuotePairReport = {
  mode: 'local',
  cutoff,
  left: { rows: 3, events: 2, issues: [['private', 1]], examples: [] },
  right: { rows: 2, events: 2, issues: [], examples: [] },
  aligned: 1,
  only_left: 1,
  only_right: 1,
  price_matches: 0,
  price_conflicts: 1,
  incomparable: 0,
  issues: [
    ['price_conflict', 1],
    ['left_different_time', 1],
    ['right_different_time', 1],
  ],
  examples: [
    [2, 2, ['price_conflict']],
    [3, null, ['left_different_time']],
    [null, 3, ['right_different_time']],
  ],
  independent_sources_verified: false,
  permission_granted: false,
  observation_days: 0,
}
afterEach(() => vi.unstubAllGlobals())
describe('两份行情 CSV 只在本机按同一时刻核对', () => {
  it('微秒不丢，时区明确，输入与加载空白分开', () => {
    expect(pairCutoff('2026-02-26 09:30:01.350001')).toBe(cutoff)
    expect(pairCutoff('2026-02-26T09:30:01.1')).toBe('2026-02-26T09:30:01.100000+08:00')
    expect(pairCutoff('  ')).toBeUndefined()
    for (const value of [
      '2026-02-29 09:00:01',
      '2026-03-01 24:00:00',
      '2026-02-26 09:30:01Z',
      '2026-02-26 09:30:01.0000001',
      'yesterday',
    ])
      expect(() => pairCutoff(value)).toThrow()
    const bytes = new Uint8Array([1])
    const schema = messages.dailyQuotePairs
    expect(schema.safeParse([bytes, bytes, cutoff]).success).toBe(true)
    expect(schema.safeParse([bytes, bytes, undefined]).success).toBe(true)
    for (const args of [
      [bytes, bytes, 'private.csv'],
      [bytes, 'private.csv', cutoff],
      [bytes, bytes, cutoff, 'path'],
      [new Uint8Array(), bytes, cutoff],
      [bytes, new Uint8Array(4194305), cutoff],
    ])
      expect(schema.safeParse(args).success).toBe(false)
  })
  it('检查共同事件、排除范围、价格结果、单侧原因、行号与上限', () => {
    expect(validPair(pair, 'local', cutoff)).toBe(true)
    expect(validPair(pair, 'synthetic')).toBe(false)
    expect(validPair(pair, 'local', cutoff.replace('350001', '350000'))).toBe(false)
    for (const change of [
      { independent_sources_verified: true },
      { permission_granted: true },
      { observation_days: 1 },
      { path: 'private.csv' },
      { aligned: 2 },
      { price_conflicts: 0, price_matches: 1 },
      { only_left: -1 },
      { cutoff: 'bad' },
      { incomparable: 1 },
      { left: null },
      { right: { ...pair.right, events: true } },
      { left: { ...pair.left, examples: [[3, ['private']]] } },
      { right: { ...pair.right, rows: 20001 } },
      { examples: [] },
      { issues: [['constructor', 1], ...pair.issues] },
      { issues: [...pair.issues, ...pair.issues] },
      ...[
        [2, 2, ['__proto__']],
        [2, 2, ['left_different_time']],
        [3, 2, ['price_conflict']],
        [1, 2, ['price_conflict']],
        [2, 4, ['price_conflict']],
        [null, null, ['price_conflict']],
        [2, 2, []],
      ].map(e => ({ examples: [e, ...pair.examples.slice(1)] })),
    ])
      expect(validPair({ ...pair, ...change }, 'local')).toBe(false)
  })
  it('分别调用样例与用户文件，按钮未指定文件名或路径，错误无回退', async () => {
    const request = vi.fn().mockResolvedValue(pair)
    const demo = vi.fn().mockResolvedValue({ ...pair, mode: 'synthetic' })
    vi.stubGlobal('window', { guanchao: { dailyQuotePairs: request, dailyQuotePairSample: demo } })
    const live = { current: true }
    await inspectPair(null, '', live)
    expect(demo.mock.calls).toEqual([[]])
    expect(request).not.toHaveBeenCalled()
    const files: [File, File] = [new File(['a'], 'secret.csv'), new File(['bc'], 'other.CSV')]
    expect(await inspectPair(files, '2026-02-26 09:30:01.350001', live)).toBe(pair)
    expect(request.mock.calls).toEqual([[new Uint8Array([97]), new Uint8Array([98, 99]), cutoff]])
    request.mockResolvedValue({ ...pair, mode: 'synthetic' })
    await expect(inspectPair(files, '', live)).rejects.toThrow('格式异常')
    request.mockRejectedValue(new Error('本机不可用'))
    await expect(inspectPair(files, '', live)).rejects.toThrow('本机不可用')
    expect(demo).toHaveBeenCalledTimes(1)
  })
  it('文件过大或扩展名错误时两边都不读，关闭后丢弃读取和核对结果', async () => {
    const live = { current: true }
    const a = new File(['a'], 'a.csv'),
      b = new File(['b'], 'b.csv')
    const read = vi.spyOn(a, 'arrayBuffer')
    const request = vi.fn()
    vi.stubGlobal('window', { guanchao: { dailyQuotePairs: request } })
    await expect(inspectPair([a, new File(['x'], 'bad.txt')], '', live)).rejects.toThrow()
    expect(read).not.toHaveBeenCalled()
    const early = inspectPair([a, b], '', live)
    live.current = false
    expect(await early).toBeUndefined()
    expect(request).not.toHaveBeenCalled()
    live.current = true
    request.mockImplementation(async () => {
      live.current = false
      return pair
    })
    expect(await inspectPair([a, b], '', live)).toBeUndefined()
    expect(request).toHaveBeenCalledOnce()
    live.current = true
    read.mockRejectedValueOnce(new Error('PRIVATE'))
    await expect(inspectPair([a, b], '', live)).rejects.toThrow('无法读取行情文件，请重新选择。')
  })
})
